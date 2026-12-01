package com.sikai;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class ConfirmationLocalizationTest {
    @Test void localizesBookingEmailsForTheRecipient() {
        Db db=mock(Db.class);
        LiveService live=mock(LiveService.class);
        JavaMailSender mail=mock(JavaMailSender.class);
        var sender=new ConfirmationService(db,live,mail,true,"from@example.test");
        var teacher=new AuthService.User("owner","Teacher","owner@example.test","instructor");
        var booking=new HashMap<String,Object>(Map.of("student_id","learner","status","confirmed",
            "student_name","Learner","teacher_name","Teacher","subject","Math","goals","Fractions",
            "email","learner@example.test","timezone","Asia/Kathmandu","meeting_url","https://meet.example.test/room",
            "start_at",Instant.parse("2026-12-01T12:00:00Z").toEpochMilli()));
        when(live.participant("booking",teacher)).thenReturn(booking);
        when(db.one("SELECT name,email,interface_language FROM app_user WHERE id=?", "learner"))
            .thenReturn(Map.of("name","Learner","email","learner@example.test","interface_language","ne"));
        sender.send("booking",teacher);
        booking.put("interface_language","ne");
        sender.sendReminder(booking,"15-minute");
        booking.put("interface_language","en");
        sender.sendReminder(booking,"24-hour");
        var messages=ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mail,times(3)).send(messages.capture());
        assertThat(messages.getAllValues().get(0).getSubject()).contains("बुकिङ पुष्टि");
        assertThat(messages.getAllValues().get(0).getText()).contains("Learner","Teacher","https://meet.example.test/room");
        assertThat(messages.getAllValues().get(1).getSubject()).contains("१५ मिनेट");
        assertThat(messages.getAllValues().get(2).getSubject()).isEqualTo("Sikai live class: 24-hour reminder");
    }
}
