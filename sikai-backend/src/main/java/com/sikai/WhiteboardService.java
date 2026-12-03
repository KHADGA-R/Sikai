package com.sikai;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.springframework.http.HttpStatus.*;

@Service
public class WhiteboardService {
    private static final String BLANK = "blank";
    private static final Pattern SLIDE_IMAGE = Pattern.compile("data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}");
    private final Db db;
    private final ObjectMapper json;
    private record PreviewKey(String slotId, String userId) {}
    private record ActivePreview(String slideId, WhiteboardController.FlowPreview preview, long expiresAt) {}
    private record ActiveCalculator(WhiteboardController.CalculatorPreview preview, long expiresAt) {}
    public record ClassroomPreviews(List<WhiteboardController.FlowPreview> flows, WhiteboardController.CalculatorPreview calculator) {}
    private final Map<PreviewKey, ActivePreview> previews = new ConcurrentHashMap<>();
    private final Map<String, ActiveCalculator> calculators = new ConcurrentHashMap<>();

    public WhiteboardService(Db db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    public Object state(String slotId, String slideId, long revision, AuthService.User user) {
        var slot = access(slotId, user);
        long current = ((Number) slot.get("board_revision")).longValue();
        if (current == revision) return Map.of("revision", current, "unchanged", true);
        requireSlide(slotId, slideId);
        var slides = db.list("SELECT id,title,image_data<>'' AS \"hasImage\" FROM live_board_slide WHERE slot_id=? ORDER BY position", slotId);
        var marks = db.list("""
            SELECT m.id,m.author_id AS "authorId",u.name AS "authorName",m.tool,m.color,m.points,m.label,
                   m.stroke_style AS "strokeStyle",m.stroke_width AS "strokeWidth",m.box_width AS "boxWidth",
                   m.text_revision AS "textRevision", m.equation, m.font_size AS "fontSize"
            FROM live_board_mark m JOIN app_user u ON u.id=m.author_id
            WHERE m.slot_id=? AND m.slide_id=? AND NOT m.cleared ORDER BY m.revision
            """, slotId, slideId);
        var erasures = db.list("""
            SELECT e.mark_id AS "markId", e.gesture_id AS "gestureId", e.points, e.radius
            FROM live_board_erase e JOIN live_board_mark m ON m.id=e.mark_id
            WHERE m.slot_id=? AND m.slide_id=? AND NOT m.cleared
            """, slotId, slideId);
        var notes = db.list("""
            SELECT n.id,n.author_id AS "authorId",u.name AS "authorName",n.color,n.kind,n.note_text AS "text",
                   n.left_pos AS x,n.top_pos AS y,n.note_width AS width,n.note_height AS height
            FROM live_board_note n JOIN app_user u ON u.id=n.author_id
            WHERE n.slot_id=? AND n.slide_id=? AND NOT n.cleared ORDER BY n.revision
            """, slotId, slideId);
        return Map.ofEntries(Map.entry("revision", current), Map.entry("subject", slot.get("subject")),
            Map.entry("instructor", user.id().equals(slot.get("owner_id"))), Map.entry("instructorId", slot.get("owner_id")),
            Map.entry("meetingUrl", slot.get("meeting_url")), Map.entry("start", slot.get("start_at")),
            Map.entry("end", slot.get("end_at")), Map.entry("sikaiVideo", slot.get("sikai_video")),
            Map.entry("teacherView", slot.get("teacher_view")), Map.entry("teacherSlideId", slot.get("teacher_slide_id")),
            Map.entry("participation", participation(slotId, slot, user)),
            Map.entry("supportsLearningObjects", true),
            Map.entry("supportsHistogram", true),
            Map.entry("supportsFlowPreviews", true),
            Map.entry("supportsCalculatorPreviews", true),
            Map.entry("supportsActivityWidgets", true),
            Map.entry("supportsMathWidgets", true),
            Map.entry("supportsGeometryWidgets", true),
            Map.entry("supportsExpandedMathWidgets", true),
            Map.entry("supportsAlgebraWidgets", true),
            Map.entry("supportsAdvancedMathWidgets", true),
            Map.entry("canUndoClear", user.id().equals(slot.get("owner_id")) &&
                (db.exists("SELECT 1 FROM live_board_mark WHERE slot_id=? AND slide_id=? AND cleared", slotId, slideId)
                || db.exists("SELECT 1 FROM live_board_note WHERE slot_id=? AND slide_id=? AND cleared", slotId, slideId))),
            Map.entry("mathsAudience", slot.get("maths_audience")), Map.entry("mathsShowAll", slot.get("maths_show_all")),
            Map.entry("slides", slides), Map.entry("marks", marks), Map.entry("erasures", erasures), Map.entry("notes", notes));
    }

    public Object image(String slotId, String slideId, AuthService.User user) {
        access(slotId, user);
        return Map.of("image", db.one("SELECT image_data FROM live_board_slide WHERE slot_id=? AND id=?", slotId, slideId).get("image_data"));
    }

    private List<Map<String,Object>> participation(String slotId, Map<String,Object> slot, AuthService.User user) {
        if (!live(slot)) return List.of();
        boolean teacher = user.id().equals(slot.get("owner_id"));
        return db.list("""
            SELECT r.id,r.kind,r.requested_at AS "requestedAt",u.name AS "studentName"
            FROM live_class_request r JOIN app_user u ON u.id=r.student_id
            WHERE r.slot_id=? AND (?=TRUE OR r.student_id=?)
              AND EXISTS (SELECT 1 FROM booking b WHERE b.slot_id=r.slot_id AND b.student_id=r.student_id AND b.status='confirmed')
            ORDER BY r.requested_at,r.id
            """, slotId, teacher, user.id());
    }

    @Transactional public void requestParticipation(String slotId, String kind, AuthService.User user) {
        var slot = liveParticipationSlot(slotId, user);
        Db.require(!user.id().equals(slot.get("owner_id")), FORBIDDEN, "Only booked students can request participation");
        var current = db.list("SELECT kind FROM live_class_request WHERE slot_id=? AND student_id=?", slotId, user.id());
        if (current.isEmpty()) {
            db.update("INSERT INTO live_class_request(id,slot_id,student_id,kind,requested_at) VALUES (?,?,?,?,?)",
                Db.id(), slotId, user.id(), kind, System.currentTimeMillis());
        } else {
            if (kind.equals(current.get(0).get("kind"))) return;
            db.update("UPDATE live_class_request SET id=?,kind=? WHERE slot_id=? AND student_id=?", Db.id(), kind, slotId, user.id());
        }
        nextRevision(slotId);
    }

    @Transactional public void removeParticipation(String slotId, String requestId, AuthService.User user) {
        var slot = liveParticipationSlot(slotId, user);
        boolean teacher = user.id().equals(slot.get("owner_id"));
        if (db.update("DELETE FROM live_class_request WHERE slot_id=? AND id=? AND (?=TRUE OR student_id=?)",
            slotId, requestId, teacher, user.id()) > 0) nextRevision(slotId);
    }

    private Map<String,Object> liveParticipationSlot(String slotId, AuthService.User user) {
        db.one("SELECT id FROM live_slot WHERE id=? FOR UPDATE", slotId);
        var slot = access(slotId, user);
        Db.require(live(slot), CONFLICT, "Participation is available during the live class");
        return slot;
    }

    private boolean live(Map<String,Object> slot) {
        long now = System.currentTimeMillis();
        return ((Number)slot.get("start_at")).longValue() <= now && now < ((Number)slot.get("end_at")).longValue();
    }

    @Transactional public void updateTeacherView(String slotId, WhiteboardController.TeacherViewInput input, AuthService.User user) {
        db.one("SELECT id FROM live_slot WHERE id=? FOR UPDATE", slotId);
        var slot = access(slotId, user);
        Db.require(user.id().equals(slot.get("owner_id")), FORBIDDEN, "Only the teacher can share the classroom view");
        Db.require(live(slot), CONFLICT, "Share the classroom view during a live class");
        Db.require(Boolean.TRUE.equals(slot.get("sikai_video")) || !Set.of("presentation","split").contains(input.view()),
            BAD_REQUEST, "This class does not have a Sikai Video presentation");
        String slideId = input.view().isEmpty() ? BLANK : input.slideId();
        requireSlide(slotId, slideId);
        db.update("""
            UPDATE live_slot SET teacher_view=?,teacher_slide_id=?,board_revision=board_revision+1
            WHERE id=? AND (teacher_view<>? OR teacher_slide_id<>?)
            """, input.view(), slideId, slotId, input.view(), slideId);
    }

    @Transactional public void clearPage(String slotId, String slideId, boolean everyone, AuthService.User user) {
        authorizeReset(slotId, slideId, user);
        String page = " WHERE slot_id=? AND slide_id=?";
        String scope = page + " AND NOT cleared" + (everyone ? "" : " AND author_id=?");
        Object[] args = everyone ? new Object[]{slotId, slideId} : new Object[]{slotId, slideId, user.id()};
        Db.require(db.exists("SELECT 1 FROM live_board_mark" + scope, args)
            || db.exists("SELECT 1 FROM live_board_note" + scope, args), CONFLICT, "There is nothing to clear on this page");
        for (String table : List.of("live_board_mark", "live_board_note")) {
            db.update("DELETE FROM " + table + page + " AND cleared", slotId, slideId);
            db.update("UPDATE " + table + " SET cleared=TRUE" + scope, args);
        }
    }

    @Transactional public void undoClear(String slotId, String slideId, AuthService.User user) {
        authorizeReset(slotId, slideId, user);
        db.update("UPDATE live_board_mark SET cleared=FALSE WHERE slot_id=? AND slide_id=? AND cleared", slotId, slideId);
        db.update("UPDATE live_board_note SET cleared=FALSE WHERE slot_id=? AND slide_id=? AND cleared", slotId, slideId);
    }

    private void authorizeReset(String slotId, String slideId, AuthService.User user) {
        var slot = access(slotId, user);
        Db.require(user.id().equals(slot.get("owner_id")), FORBIDDEN, "Only the class teacher can reset this page");
        requireSlide(slotId, slideId);
        nextRevision(slotId);
    }

    @Transactional public void updateMathsMenu(String slotId, WhiteboardController.MathsMenuInput input, AuthService.User user) {
        var slot = access(slotId, user);
        Db.require(user.id().equals(slot.get("owner_id")), FORBIDDEN, "Only the instructor can change the class Maths menu");
        db.update("""
            UPDATE live_slot SET maths_audience=?,maths_show_all=?,board_revision=board_revision+1 WHERE id=?
            """, input.audience(), input.showAll() && !input.audience().equals("all"), slotId);
    }

    @Transactional public Object addSlide(String slotId, WhiteboardController.SlideInput input, AuthService.User user) {
        var slot = access(slotId, user);
        Db.require(user.id().equals(slot.get("owner_id")), FORBIDDEN, "Only the instructor can add slides");
        Db.require(input.image().isEmpty() || SLIDE_IMAGE.matcher(input.image()).matches(), BAD_REQUEST, "Use a PNG, JPEG or WebP image");
        nextRevision(slotId);
        int count = ((Number) db.one("SELECT COUNT(*) AS total FROM live_board_slide WHERE slot_id=?", slotId).get("total")).intValue();
        Db.require(count < 12, CONFLICT, "This classroom already has 12 slides");
        String id = Db.id();
        db.update("INSERT INTO live_board_slide(id,slot_id,position,title,image_data) VALUES (?,?,?,?,?)",
            id, slotId, count + 1, input.title().trim(), input.image());
        return Map.of("id", id);
    }

    @Transactional public Object addMark(String slotId, WhiteboardController.MarkInput input, AuthService.User user) {
        access(slotId, user);
        requireSlide(slotId, input.slideId());
        boolean validMark = switch (input.tool()) {
            case "text" -> input.points().size() == 1 && !input.label().isBlank();
            case "pen", "highlighter" -> input.label().isEmpty();
            default -> input.points().size() == 2 && input.label().isEmpty();
        };
        Db.require(validMark, BAD_REQUEST, "Provide a text position, stroke, or two shape corners");
        long revision = nextRevision(slotId);
        int count = ((Number) db.one("SELECT COUNT(*) AS total FROM live_board_mark WHERE slot_id=? AND slide_id=? AND NOT cleared", slotId, input.slideId()).get("total")).intValue();
        Db.require(count < 500, CONFLICT, "This slide is full. Use another slide or remove a mark.");
        String id = Db.id();
        String style = input.strokeStyle() == null ? "solid" : input.strokeStyle();
        int width = input.strokeWidth() == null ? ("highlighter".equals(input.tool()) ? 20 : 4) : input.strokeWidth();
        db.update("""
            INSERT INTO live_board_mark(id,slot_id,slide_id,author_id,tool,color,points,label,revision,stroke_style,stroke_width,box_width,equation,font_size)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """, id, slotId, input.slideId(), user.id(), input.tool(), input.color(),
            json.valueToTree(input.points()).toString(), input.label().trim(), revision, style, width,
            "text".equals(input.tool()) ? input.boxWidth() : null,
            "text".equals(input.tool()) && Boolean.TRUE.equals(input.equation()), input.fontSize() == null ? 24 : input.fontSize());
        return Map.of("id", id);
    }

    @Transactional public void updateText(String slotId, String markId, WhiteboardController.TextInput input, AuthService.User user) {
        access(slotId, user);
        long revision = nextRevision(slotId);
        var mark = db.one("""
            SELECT text_revision FROM live_board_mark WHERE id=? AND slot_id=? AND author_id=? AND tool='text' AND NOT cleared
            """, markId, slotId, user.id());
        Db.require(((Number) mark.get("text_revision")).longValue() == input.textRevision(), CONFLICT,
            "This answer changed in another tab. Reopen it before saving.");
        db.update("""
            UPDATE live_board_mark SET label=?,points=?,box_width=?,color=?,text_revision=?,
                equation=COALESCE(?,equation),font_size=COALESCE(?,font_size) WHERE id=?
            """,
            input.label().trim(), json.valueToTree(List.of(input.point())).toString(), input.boxWidth(),
            input.color(), revision, input.equation(), input.fontSize(), markId);
    }

    @Transactional public void deleteMark(String slotId, String markId, AuthService.User user) {
        access(slotId, user);
        nextRevision(slotId);
        Db.require(db.update("DELETE FROM live_board_mark WHERE slot_id=? AND id=? AND author_id=? AND NOT cleared", slotId, markId, user.id()) == 1,
            NOT_FOUND, "Your mark was not found");
    }

    @Transactional public void erase(String slotId, WhiteboardController.EraseInput input, AuthService.User user) {
        access(slotId, user);
        requireSlide(slotId, input.slideId());
        nextRevision(slotId);
        var targets = new HashSet<>(input.markIds());
        String gestureId = Db.id();
        String points = json.valueToTree(input.points()).toString();
        int radius = input.radius() == null ? 15 : input.radius();
        var marks = db.list("SELECT id FROM live_board_mark WHERE slot_id=? AND slide_id=? AND author_id=? AND NOT cleared",
            slotId, input.slideId(), user.id());
        for (var mark : marks) {
            String id = (String) mark.get("id");
            if (targets.contains(id)) {
                db.update("INSERT INTO live_board_erase(mark_id,gesture_id,points,radius) VALUES (?,?,?,?)",
                    id, gestureId, points, radius);
            }
        }
    }

    @Transactional public Object addNote(String slotId, WhiteboardController.NoteInput input, AuthService.User user) {
        access(slotId, user);
        requireSlide(slotId, input.slideId());
        long revision = nextRevision(slotId);
        int count = ((Number) db.one("SELECT COUNT(*) AS total FROM live_board_note WHERE slot_id=? AND slide_id=? AND NOT cleared",
            slotId, input.slideId()).get("total")).intValue();
        Db.require(count < 50, CONFLICT, "This slide already has 50 whiteboard objects");
        int offset = 60 + (count % 8) * 25;
        String id = Db.id();
        String kind = input.kind() == null ? "sticky" : input.kind();
        boolean sticky = kind.equals("sticky");
        Db.require(!input.histogram() || kind.equals("graph"), BAD_REQUEST, "A histogram must use the graph tool");
        Db.require(input.widget() == null || kind.equals("graph") && !input.histogram(), BAD_REQUEST, "Invalid whiteboard widget");
        String content = input.widget() != null ? "{\"widget\":\"" + input.widget() + "\"}"
            : input.histogram() ? "{\"histogram\":true}" : "";
        int height = "coordinate-grid".equals(input.widget()) || "point-plotter".equals(input.widget())
            || "decimal-grid".equals(input.widget()) || "line-graph".equals(input.widget())
            || "function-grapher".equals(input.widget()) || "transformations".equals(input.widget())
            || "integral-graph".equals(input.widget()) || "trig-graphs".equals(input.widget()) ? 620
            : "2d-shapes".equals(input.widget()) ? 540 : 390;
        db.update("""
            INSERT INTO live_board_note(id,slot_id,slide_id,author_id,color,kind,note_text,left_pos,top_pos,note_width,note_height,revision)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
            """, id, slotId, input.slideId(), user.id(), input.color(), kind, content, offset, offset,
            sticky ? 250 : 560, sticky ? 275 : height, revision);
        return Map.of("id", id);
    }

    @Transactional public void updateNote(String slotId, String noteId, WhiteboardController.NoteUpdate input, AuthService.User user) {
        access(slotId, user);
        nextRevision(slotId);
        var bounds = input.bounds();
        Db.require(input.text() != null || bounds != null, BAD_REQUEST, "Enter a note change");
        Db.require(bounds == null || bounds.x() + bounds.width() <= 1000 && bounds.y() + bounds.height() <= 1000,
            BAD_REQUEST, "Keep the note inside the whiteboard");
        int updated = db.update("""
            UPDATE live_board_note SET note_text=COALESCE(?,note_text),left_pos=COALESCE(?,left_pos),
                top_pos=COALESCE(?,top_pos),note_width=COALESCE(?,note_width),note_height=COALESCE(?,note_height)
            WHERE slot_id=? AND id=? AND author_id=? AND NOT cleared
            """, input.text(), bounds == null ? null : bounds.x(), bounds == null ? null : bounds.y(),
            bounds == null ? null : bounds.width(), bounds == null ? null : bounds.height(), slotId, noteId, user.id());
        Db.require(updated == 1, NOT_FOUND, "Your sticky note was not found");
    }

    @Transactional public void deleteNote(String slotId, String noteId, AuthService.User user) {
        access(slotId, user);
        nextRevision(slotId);
        Db.require(db.update("DELETE FROM live_board_note WHERE slot_id=? AND id=? AND author_id=? AND NOT cleared", slotId, noteId, user.id()) == 1,
            NOT_FOUND, "Your sticky note was not found");
    }

    Map<String,Object> access(String slotId, AuthService.User user) {
        var slot = db.one("""
            SELECT s.board_revision,s.closed,s.meeting_url,s.start_at,s.end_at,s.sikai_video,s.maths_audience,s.maths_show_all,s.teacher_view,s.teacher_slide_id,t.owner_id,t.subject FROM live_slot s
            JOIN teacher t ON t.id=s.teacher_id WHERE s.id=?
            """, slotId);
        Db.require(!Boolean.TRUE.equals(slot.get("closed")) && (user.id().equals(slot.get("owner_id"))
            || db.exists("SELECT id FROM booking WHERE slot_id=? AND student_id=? AND status='confirmed'", slotId, user.id())),
            FORBIDDEN, "This whiteboard is available to the instructor and confirmed students");
        return slot;
    }

    public ClassroomPreviews classroomPreviews(String slotId, WhiteboardController.FlowPulse input, AuthService.User user,
                                               boolean includeCalculator) {
        var slot = access(slotId, user);
        var key = new PreviewKey(slotId, user.id());
        var preview = input.preview();
        long now = System.currentTimeMillis();
        previews.entrySet().removeIf(entry -> entry.getValue().expiresAt() <= now);
        if (preview == null) {
            previews.remove(key);
        } else if (db.exists("SELECT id FROM live_board_note WHERE id=? AND slot_id=? AND slide_id=? AND author_id=? AND kind='flowchart' AND NOT cleared",
                preview.noteId(), slotId, input.slideId(), user.id())) {
            previews.put(key, new ActivePreview(input.slideId(), preview, now + 2500));
        } else {
            previews.remove(key);
        }
        var flows = previews.entrySet().stream()
            .filter(entry -> entry.getKey().slotId().equals(slotId) && !entry.getKey().equals(key)
                && entry.getValue().slideId().equals(input.slideId()))
            .map(entry -> entry.getValue().preview()).toList();
        if (!includeCalculator) return new ClassroomPreviews(flows, null);
        calculators.entrySet().removeIf(entry -> entry.getValue().expiresAt() <= now);
        if (user.id().equals(slot.get("owner_id"))) {
            if (input.calculator() == null) calculators.remove(slotId);
            else calculators.put(slotId, new ActiveCalculator(input.calculator(), now + 2500));
            return new ClassroomPreviews(flows, null);
        }
        var calculator = calculators.get(slotId);
        return new ClassroomPreviews(flows, calculator == null ? null : calculator.preview());
    }

    private void requireSlide(String slotId, String slideId) {
        Db.require(BLANK.equals(slideId) || db.exists("SELECT id FROM live_board_slide WHERE slot_id=? AND id=?", slotId, slideId),
            NOT_FOUND, "Slide not found");
    }

    private long nextRevision(String slotId) {
        db.update("UPDATE live_slot SET board_revision=board_revision+1 WHERE id=?", slotId);
        return ((Number) db.one("SELECT board_revision FROM live_slot WHERE id=?", slotId).get("board_revision")).longValue();
    }
}
