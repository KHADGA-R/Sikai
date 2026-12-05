package com.sikai;

import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.MailException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import static org.springframework.http.HttpStatus.CONFLICT;

@Service
public class TeacherClassAssignmentEmail {
    private final Db db;
    private final JavaMailSender mail;
    private final TransactionTemplate transactions;
    private final boolean enabled;
    private final String from;
    private final String frontend;

    public TeacherClassAssignmentEmail(Db db, JavaMailSender mail, PlatformTransactionManager manager,
                                       @Value("${sikai.email-enabled}") boolean enabled,
                                       @Value("${sikai.email-from}") String from,
                                       @Value("${sikai.email-frontend-url}") String frontend) {
        this.db = db;
        this.mail = mail;
        this.transactions = new TransactionTemplate(manager);
        this.enabled = enabled;
        this.from = from;
        this.frontend = frontend.replaceAll("/+$", "");
    }

    boolean enabled() { return enabled; }

    void retry(String id) {
        Db.require(enabled, CONFLICT, "Email delivery is disabled");
        int updated = db.update("""
            UPDATE live_slot SET teacher_email_status='queued'
            WHERE id=? AND platform_organized AND NOT closed AND start_at>? AND teacher_email_status='failed'
            """, id, System.currentTimeMillis());
        Db.require(updated == 1, CONFLICT, "Only failed emails for upcoming classes can be retried");
    }

    @Scheduled(initialDelay = 15_000, fixedDelay = 15_000)
    public void sendQueued() {
        if (!enabled) return;
        var slots = db.list("""
            SELECT id FROM live_slot WHERE teacher_email_status='queued' AND NOT closed AND start_at>?
            ORDER BY start_at,id LIMIT 20
            """, System.currentTimeMillis());
        for (var slot : slots) {
            String id = (String) slot.get("id");
            transactions.executeWithoutResult(status -> send(id));
        }
    }

    private void send(String id) {
        if (!db.exists("""
            SELECT id FROM live_slot
            WHERE id=? AND teacher_email_status='queued' AND NOT closed AND start_at>? FOR UPDATE
            """, id, System.currentTimeMillis())) return;
        var rows = db.list("""
            SELECT u.email,u.name,u.interface_language,s.start_at,s.end_at,
                COALESCE(s.demo_subject,s.session_subject,t.subject) AS subject,
                COALESCE(s.paid_title,s.session_title,s.demo_subject,s.session_subject,t.subject) AS title
            FROM live_slot s JOIN teacher t ON t.id=s.teacher_id JOIN app_user u ON u.id=t.owner_id
            WHERE s.id=?
            """, id);
        if (rows.isEmpty()) return;
        var slot = rows.get(0);
        long start = ((Number)slot.get("start_at")).longValue();
        long minutes = (((Number)slot.get("end_at")).longValue()-start)/60_000;
        boolean nepali = "ne".equals(slot.get("interface_language"));
        Locale locale = nepali ? Locale.forLanguageTag("ne-NP") : Locale.ENGLISH;
        String when = DateTimeFormatter.ofPattern("EEE, d MMM yyyy HH:mm 'UTC'", locale)
            .withZone(ZoneOffset.UTC).format(Instant.ofEpochMilli(start));
        String link = frontend + "/teaching/classes/" + id;
        var message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo((String) slot.get("email"));
        message.setSubject((nepali ? "सिकाइले तोकेको कक्षा — " : "Sikai class assigned — ") + slot.get("title"));
        message.setText(nepali
            ? "नमस्कार " + slot.get("name") + ",\n\nसिकाइले तपाईंलाई यो कक्षा तोकेको छ।\nकक्षा: " + slot.get("title")
                + "\nविषय: " + slot.get("subject") + "\nसुरु हुने समय: " + when + "\nअवधि: " + minutes
                + " मिनेट\n\nस्थानीय समय र कक्षा विवरण हेर्नुहोस्: " + link
            : "Hello " + slot.get("name") + ",\n\nSikai assigned you this class.\nClass: " + slot.get("title")
                + "\nSubject: " + slot.get("subject") + "\nStarts: " + when + "\nDuration: " + minutes
                + " minutes\n\nView class and local time: " + link);
        String state = "sent";
        try {
            mail.send(message);
        } catch (MailException failure) {
            state = "failed";
            LoggerFactory.getLogger(getClass()).warn("Teacher assignment email failed for class {}", id);
        }
        db.update("UPDATE live_slot SET teacher_email_status=? WHERE id=?", state, id);
    }
}
