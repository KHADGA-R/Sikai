package com.sikai;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.time.format.DecimalStyle;
import java.util.Locale;
import java.util.Map;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.stereotype.Service;

/** Email uses persisted booking details and recipients, never arbitrary client email payloads. */
@Service
public class ConfirmationService {
    private final Db db; private final LiveService live; private final JavaMailSender mail;
    private final boolean enabled; private final String from;

    /** Configure optional SMTP delivery and the sender address for persisted booking confirmations. */
    public ConfirmationService(Db db,LiveService live,JavaMailSender mail,@Value("${sikai.email-enabled}") boolean enabled,@Value("${sikai.email-from}") String from) { this.db=db; this.live=live; this.mail=mail; this.enabled=enabled; this.from=from; }

    /**
     * Authorize the booking participant and build email from saved class details and student identity.
     * Disabled or failed delivery returns a notice and does not undo the already committed booking.
     */
    public Map<String,Object> send(String id,AuthService.User user) {
        var booking=live.participant(id,user);
        Db.require("confirmed".equals(booking.get("status")),org.springframework.http.HttpStatus.CONFLICT,"Booking is not confirmed");
        if(!enabled) return Map.of("sent",false,"message","SMTP email is disabled; booking is saved");
        var student=db.one("SELECT name,email,interface_language FROM app_user WHERE id=?",booking.get("student_id"));
        boolean nepali="ne".equals(student.get("interface_language"));
        var message=new SimpleMailMessage(); message.setFrom(from); message.setTo((String)student.get("email"));
        message.setSubject(nepali?"सिकाइ प्रत्यक्ष कक्षा बुकिङ पुष्टि":"Sikai live-class confirmation");
        String start=startTime(booking,nepali);
        if (nepali) {
            message.setText("नमस्कार "+student.get("name")+",\n"+booking.get("teacher_name")+" सँगको तपाईंको कक्षा पुष्टि भएको छ।\nविषय: "+booking.get("subject")+"\nसुरु हुने समय: "+start+"\n"+joinDetails(booking,true)+"\nसिकाइका लक्ष्य: "+booking.get("goals")+"\nबुकिङ: "+id);
        } else {
            message.setText("Hello "+student.get("name")+",\nYour class with "+booking.get("teacher_name")+" is confirmed.\nSubject: "+booking.get("subject")+"\nStarts: "+start+"\n"+joinDetails(booking,false)+"\nGoals: "+booking.get("goals")+"\nBooking: "+id);
        }
        try { mail.send(message); return Map.of("sent",true); }
        catch(org.springframework.mail.MailException e) { LoggerFactory.getLogger(getClass()).warn("Confirmation delivery failed for booking {}",id); return Map.of("sent",false,"message","Email delivery failed; booking is saved"); }
    }

    void sendReminder(Map<String,Object> booking, String label) {
        var message = new SimpleMailMessage();
        message.setFrom(from);
        message.setTo((String) booking.get("email"));
        boolean nepali="ne".equals(booking.get("interface_language"));
        String reminder=label.equals("24-hour")?"२४ घण्टा":"१५ मिनेट";
        message.setSubject(nepali ? "सिकाइ प्रत्यक्ष कक्षा "+reminder+" बाँकी" : "Sikai live class: " + label + " reminder");
        message.setText(nepali
            ? "नमस्कार " + booking.get("student_name") + ",\n\n"
              + booking.get("teacher_name") + " सँगको तपाईंको प्रत्यक्ष कक्षा छिट्टै सुरु हुँदैछ।\n"
              + "विषय: " + booking.get("subject") + "\nसुरु हुने समय: " + startTime(booking,true) + "\n" + joinDetails(booking,true)
            : "Hello " + booking.get("student_name") + ",\n\n"
            + "Your live class with " + booking.get("teacher_name") + " is coming up.\n"
            + "Subject: " + booking.get("subject") + "\n"
            + "Starts: " + startTime(booking,false) + "\n"
            + joinDetails(booking,false));
        mail.send(message);
    }

    private String joinDetails(Map<String,Object> booking,boolean nepali) {
        String link = (String) booking.get("meeting_url");
        if (nepali) return link.isBlank() ? "सहभागी हुन सिकाइमा प्रत्यक्ष कक्षाहरू खोलेर मेरा कक्षाहरूमा जानुहोस्।" : "बैठकको लिङ्क: " + link;
        return link.isBlank() ? "Open Live Classes > My Bookings in Sikai to join." : "Meeting: " + link;
    }

    private String startTime(Map<String,Object> booking,boolean nepali) {
        var start=Instant.ofEpochMilli(((Number) booking.get("start_at")).longValue())
            .atZone(ZoneId.of((String) booking.get("timezone")));
        if (!nepali) return start.toString();
        var locale=Locale.forLanguageTag("ne-NP");
        return DateTimeFormatter.ofPattern("EEEE, d MMMM yyyy, HH:mm z",locale)
            .withDecimalStyle(DecimalStyle.of(locale)).format(start);
    }
}
