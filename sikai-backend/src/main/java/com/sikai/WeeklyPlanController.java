package com.sikai;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import static org.springframework.http.HttpStatus.*;

@RestController
@RequestMapping("/api")
public class WeeklyPlanController {
    private final Db db;
    private final CatalogService catalog;
    private final WeeklyPlanInsights insights;

    public WeeklyPlanController(Db db, CatalogService catalog, WeeklyPlanInsights insights) {
        this.db = db;
        this.catalog = catalog;
        this.insights = insights;
    }

    record Plan(@Size(max=36) String id, @NotBlank @Pattern(regexp="\\d{4}-\\d{2}-\\d{2}") String startsOn,
                @NotBlank @Size(max=1000) String objective, boolean published, @Size(max=36) String slotId,
                @Positive Long lessonId, @NotNull @Size(max=30) List<@NotBlank @Size(max=36) String> assignmentIds) {}

    private static final String WEEKS = """
        SELECT w.id,w.starts_on AS "startsOn",w.objective,w.published,w.slot_id AS "slotId",
               sl.start_at AS "sessionStart",sl.end_at AS "sessionEnd",sl.teacher_id AS "sessionTeacher",
               l.id AS "lessonId",l.title AS "lessonTitle"
        FROM course_week w LEFT JOIN live_slot sl ON sl.id=w.slot_id LEFT JOIN lesson l ON l.id=w.lesson_id
        WHERE w.course_id=?
        """;

    @GetMapping("/courses/{courseId}/weekly-plan")
    @Transactional(readOnly=true)
    public Object plans(@PathVariable long courseId, @AuthenticationPrincipal AuthService.User user) {
        catalog.accessContent(courseId,user);
        var course = db.one("SELECT title,owner_id,published FROM course WHERE id=?",courseId);
        boolean teacher = user.role().equals("admin") || user.id().equals(course.get("owner_id"));
        Db.require(teacher || Boolean.TRUE.equals(course.get("published")),NOT_FOUND,"Course is unavailable");
        var weeks = db.list(WEEKS + (teacher ? "" : " AND w.published=TRUE") + " ORDER BY w.starts_on",courseId);
        var items = db.list("""
            SELECT wa.week_id AS "weekId",a.id,a.title,a.kind,a.due_at AS "dueAt",
                   (a.activity_definition IS NOT NULL) AS activity,a.activity_published AS "activityPublished",
                   (a.asset_id IS NOT NULL) AS worksheet,
                   (s.student_id IS NOT NULL OR EXISTS (
                       SELECT 1 FROM activity_attempt t WHERE t.scope_id=a.id AND t.student_id=? AND t.finished_at IS NOT NULL
                   )) AS submitted
            FROM course_week_assignment wa JOIN course_week w ON w.id=wa.week_id
            JOIN course_assignment a ON a.id=wa.assignment_id
            LEFT JOIN assignment_submission s ON s.assignment_id=a.id AND s.student_id=?
            WHERE w.course_id=?
            ORDER BY a.due_at,a.title,a.id
            """,user.id(),user.id(),courseId);
        for (var week : weeks) {
            week.put("items",items.stream().filter(item -> week.get("id").equals(item.get("weekId")) &&
                (teacher || Boolean.TRUE.equals(item.get("activityPublished")) || Boolean.TRUE.equals(item.get("submitted")))).toList());
            week.put("booked",!teacher && week.get("slotId") != null && db.exists("""
                SELECT 1 FROM booking WHERE slot_id=? AND student_id=? AND status='confirmed'
                """,week.get("slotId"),user.id()));
            week.put("lessonCompleted",!teacher && week.get("lessonId") != null &&
                db.exists("SELECT lesson_id FROM progress WHERE lesson_id=? AND user_id=?",week.get("lessonId"),user.id()));
        }
        var result = new LinkedHashMap<String,Object>();
        result.put("courseTitle",course.get("title"));
        result.put("teacher",teacher);
        result.put("weeks",weeks);
        if (teacher) {
            result.put("sessions",db.list("""
                SELECT s.id,s.start_at AS "startAt" FROM live_slot s JOIN teacher t ON t.id=s.teacher_id
                WHERE t.owner_id=? ORDER BY s.start_at DESC
                """,course.get("owner_id")));
            result.put("lessons",db.list("""
                SELECT l.id,l.title FROM lesson l JOIN topic t ON t.id=l.topic_id WHERE t.course_id=? ORDER BY l.id
                """,courseId));
            result.put("assignments",db.list("""
                SELECT id,title,(activity_definition IS NOT NULL) AS activity FROM course_assignment WHERE course_id=? ORDER BY title,id
                """,courseId));
        }
        return result;
    }

    @PutMapping("/courses/{courseId}/weekly-plan")
    @Transactional
    public Object save(@PathVariable long courseId,@Valid @RequestBody Plan plan,@AuthenticationPrincipal AuthService.User user) {
        catalog.owner(courseId,user);
        var course = db.one("SELECT owner_id FROM course WHERE id=? FOR UPDATE",courseId);
        LocalDate starts;
        try { starts=LocalDate.parse(plan.startsOn()); }
        catch (DateTimeParseException error) { throw new org.springframework.web.server.ResponseStatusException(BAD_REQUEST,"Choose a valid week start date"); }
        String id = plan.id() == null ? Db.id() : plan.id();
        Db.require(!db.exists("SELECT id FROM course_week WHERE course_id=? AND starts_on=? AND id<>?",courseId,starts.toString(),id),
            CONFLICT,"A plan already starts on this date");
        if (plan.slotId()!=null) db.one("""
            SELECT s.id FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=? AND t.owner_id=?
            """,plan.slotId(),course.get("owner_id"));
        if (plan.lessonId()!=null) db.one("""
            SELECT l.id FROM lesson l JOIN topic t ON t.id=l.topic_id WHERE l.id=? AND t.course_id=?
            """,plan.lessonId(),courseId);
        var items = new LinkedHashSet<>(plan.assignmentIds());
        for (String item : items) db.one("SELECT id FROM course_assignment WHERE id=? AND course_id=?",item,courseId);
        if (plan.id()==null) {
            db.update("INSERT INTO course_week(id,course_id,starts_on,objective,published,slot_id,lesson_id) VALUES(?,?,?,?,?,?,?)",
                id,courseId,starts.toString(),plan.objective().trim(),plan.published(),plan.slotId(),plan.lessonId());
        } else {
            Db.require(db.update("""
                UPDATE course_week SET starts_on=?,objective=?,published=?,slot_id=?,lesson_id=? WHERE id=? AND course_id=?
                """,starts.toString(),plan.objective().trim(),plan.published(),plan.slotId(),plan.lessonId(),id,courseId)==1,
                NOT_FOUND,"Week not found");
            db.update("DELETE FROM course_week_assignment WHERE week_id=?",id);
        }
        for (String item : items) db.update("INSERT INTO course_week_assignment(week_id,assignment_id) VALUES(?,?)",id,item);
        return Map.of("id",id);
    }

    @GetMapping("/courses/{courseId}/weekly-plan/{weekId}/insights")
    @Transactional(readOnly=true)
    public Object insights(@PathVariable long courseId,@PathVariable String weekId,@AuthenticationPrincipal AuthService.User user)
        throws Exception {
        catalog.owner(courseId,user);
        return insights.summarize(db.one(WEEKS + " AND w.id=?",courseId,weekId));
    }

    @GetMapping("/instructor/review-queue")
    @Transactional(readOnly=true)
    public Object queue(@RequestParam(required=false) Long courseId,@RequestParam(required=false) String weekId,
                        @RequestParam(defaultValue="pending") String status,@RequestParam(defaultValue="0") int page,
                        @AuthenticationPrincipal AuthService.User user) {
        catalog.instructor(user);
        Db.require(Set.of("pending","reviewed","all").contains(status) && page>=0 && page<=10000,BAD_REQUEST,"Invalid review filters");
        if (courseId!=null) catalog.owner(courseId,user);
        if (weekId!=null) {
            Db.require(courseId!=null,BAD_REQUEST,"Choose a course for this week");
            db.one("SELECT id FROM course_week WHERE id=? AND course_id=?",weekId,courseId);
        }
        boolean admin=user.role().equals("admin");
        var courses=db.list("SELECT id,title FROM course WHERE (owner_id=? OR ?=TRUE) ORDER BY title,id",user.id(),admin);
        var weeks=courseId==null ? List.of() :
            db.list("SELECT id,starts_on AS \"startsOn\" FROM course_week WHERE course_id=? ORDER BY starts_on DESC",courseId);
        var args = new ArrayList<Object>(List.of(user.id(),admin));
        var sql = new StringBuilder("""
            SELECT a.id AS "assignmentId",a.title AS "assignmentTitle",c.id AS "courseId",c.title AS "courseTitle",
                   u.id AS "studentId",u.name AS "studentName",s.submitted_at AS "submittedAt",
                   (s.score IS NOT NULL OR s.feedback IS NOT NULL) AS reviewed
            FROM assignment_submission s JOIN course_assignment a ON a.id=s.assignment_id
            JOIN course c ON c.id=a.course_id JOIN app_user u ON u.id=s.student_id
            WHERE (c.owner_id=? OR ?=TRUE)
            """);
        if (courseId!=null) { sql.append(" AND c.id=?"); args.add(courseId); }
        if (weekId!=null) {
            sql.append(" AND EXISTS (SELECT 1 FROM course_week_assignment wa WHERE wa.assignment_id=a.id AND wa.week_id=?)");
            args.add(weekId);
        }
        if (status.equals("pending")) sql.append(" AND s.score IS NULL AND s.feedback IS NULL");
        if (status.equals("reviewed")) sql.append(" AND (s.score IS NOT NULL OR s.feedback IS NOT NULL)");
        sql.append(" ORDER BY s.submitted_at,a.id,u.id LIMIT 26 OFFSET ?");
        args.add(page*25);
        var rows=db.list(sql.toString(),args.toArray());
        return Map.of("courses",courses,"weeks",weeks,"submissions",rows.stream().limit(25).toList(),"hasMore",rows.size()>25);
    }
}
