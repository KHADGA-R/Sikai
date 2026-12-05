package com.sikai;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/live-classes")
public class AdminLiveClassesController {
    private final LiveService live;
    private final TeacherClassAssignmentEmail email;

    public AdminLiveClassesController(LiveService live, TeacherClassAssignmentEmail email) {
        this.live = live;
        this.email = email;
    }

    @GetMapping
    public Object schedule(@AuthenticationPrincipal AuthService.User admin) {
        var slots=live.platformSchedule(admin);
        slots.forEach(slot -> slot.put("teacherEmailEnabled",email.enabled()));
        return slots;
    }

    @PostMapping("/slots/{id}/teacher-email/retry")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void retryEmail(@PathVariable String id) { email.retry(id); }

    @GetMapping("/teachers")
    public Object teachers(@AuthenticationPrincipal AuthService.User admin) { return live.assignableTeachers(admin); }

    @PostMapping("/teachers/{teacherId}/slots") @ResponseStatus(HttpStatus.CREATED)
    public Object publish(@PathVariable String teacherId, @Valid @RequestBody LiveService.SlotInput input,
                          @AuthenticationPrincipal AuthService.User admin) {
        return live.addPlatformSlot(teacherId,input,admin);
    }

    @PostMapping("/teachers/{teacherId}/cohorts") @ResponseStatus(HttpStatus.CREATED)
    public Object publishSeries(@PathVariable String teacherId, @Valid @RequestBody LiveService.CohortInput input,
                                @AuthenticationPrincipal AuthService.User admin) {
        return live.addPlatformCohort(teacherId,input,admin);
    }
}
