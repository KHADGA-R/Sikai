package com.sikai;

import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/admin/live-classes")
public class AdminLiveClassesController {
    private final LiveService live;

    public AdminLiveClassesController(LiveService live) { this.live = live; }

    @GetMapping
    public Object schedule(@AuthenticationPrincipal AuthService.User admin) { return live.platformSchedule(admin); }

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
