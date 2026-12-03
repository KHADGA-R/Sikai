package com.sikai;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static org.springframework.http.HttpStatus.FORBIDDEN;

@RestController
@RequestMapping("/api/me/course-discovery")
public class StudentDiscoveryController {
    public record Interests(@NotNull @Size(max=30) List<@NotNull String> categories) {}

    private final Db db;
    private final CatalogService catalog;

    public StudentDiscoveryController(Db db, CatalogService catalog) {
        this.db = db;
        this.catalog = catalog;
    }

    @GetMapping
    public Object discovery(@AuthenticationPrincipal AuthService.User user) {
        student(user);
        var interests = db.list("SELECT category FROM student_course_interest WHERE user_id=? ORDER BY category", user.id())
            .stream().map(row -> row.get("category")).toList();
        var recent = db.list(CatalogService.SELECT + " " + """
            JOIN course_view_history h ON h.course_id=c.id
            WHERE c.published=TRUE AND h.user_id=?
            ORDER BY h.viewed_at DESC,c.id DESC LIMIT 4
            """, user.id());
        var recommended = db.list(CatalogService.SELECT.replace(" FROM course c JOIN", """
            , COALESCE((SELECT SUM(affinity.weight) FROM (
                SELECT category,8 AS weight FROM student_course_interest WHERE user_id=?
                UNION ALL SELECT wc.category,4 FROM wishlist w JOIN course wc ON wc.id=w.course_id WHERE w.user_id=? AND wc.published=TRUE
                UNION ALL SELECT vc.category,1 FROM course_view_history v JOIN course vc ON vc.id=v.course_id WHERE v.user_id=? AND vc.published=TRUE
            ) affinity WHERE affinity.category=c.category),0) AS affinity_score FROM course c JOIN
            """) + " " + """
            WHERE c.published=TRUE AND NOT EXISTS (SELECT 1 FROM enrollment e WHERE e.course_id=c.id AND e.user_id=?)
            ORDER BY affinity_score DESC,"recentEnrollmentCount" DESC,"enrollmentCount" DESC,c.rating DESC,c.id DESC LIMIT 4
            """, user.id(), user.id(), user.id(), user.id());
        boolean personalized = recommended.stream().anyMatch(row -> ((Number) row.get("affinity_score")).intValue() > 0);
        if (personalized) recommended = recommended.stream().filter(row -> ((Number) row.get("affinity_score")).intValue() > 0).toList();
        return Map.of("interests", interests, "recent", recent, "recommended", recommended, "personalized", personalized);
    }

    @PutMapping("/views/{courseId}")
    @Transactional
    public void view(@PathVariable long courseId, @AuthenticationPrincipal AuthService.User user) {
        lockStudent(user);
        if (!Boolean.TRUE.equals(catalog.course(courseId, user).get("published"))) return;
        long now = System.currentTimeMillis();
        db.update("DELETE FROM course_view_history WHERE user_id=? AND course_id=?", user.id(), courseId);
        db.update("INSERT INTO course_view_history(user_id,course_id,viewed_at) VALUES (?,?,?)", user.id(), courseId, now);
        db.update("""
            DELETE FROM course_view_history WHERE user_id=? AND course_id IN (
                SELECT course_id FROM course_view_history WHERE user_id=? ORDER BY viewed_at DESC,course_id DESC OFFSET 20
            )
            """, user.id(), user.id());
    }

    @DeleteMapping("/views")
    @Transactional
    public void clear(@AuthenticationPrincipal AuthService.User user) {
        lockStudent(user);
        db.update("DELETE FROM course_view_history WHERE user_id=?", user.id());
    }

    @PutMapping("/interests")
    @Transactional
    public void interests(@Valid @RequestBody Interests input, @AuthenticationPrincipal AuthService.User user) {
        lockStudent(user);
        var categories = new LinkedHashSet<>(input.categories());
        categories.forEach(category -> catalog.classification(category, null));
        db.update("DELETE FROM student_course_interest WHERE user_id=?", user.id());
        for (String category : categories) db.update("INSERT INTO student_course_interest(user_id,category) VALUES (?,?)", user.id(), category);
    }

    private void lockStudent(AuthService.User user) {
        student(user);
        db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE", user.id());
    }

    private void student(AuthService.User user) {
        Db.require(user != null && "student".equals(user.role()), FORBIDDEN, "Student access required");
    }
}
