package com.sikai;

import jakarta.validation.constraints.*;
import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.springframework.http.HttpStatus.*;

/** Scheduling transactions lock one database row so conflict checks and writes are atomic. */
@Service
public class LiveService {
    /** Public teaching metadata; ownership and the teacher name are derived from the principal. */
    public record TeacherInput(@NotBlank String subject,@NotBlank @Size(max=1000) String bio,@NotBlank @Size(max=120) String languages,@Size(max=300000) String photoUrl) {}
    /** Start is epoch milliseconds; duration is one of the supported minute values. */
    public record SlotInput(long start,int minutes,@NotNull @Size(max=2048) String meetingUrl,@Min(1) @Max(50) Integer capacity,
                            Boolean sikaiVideo,@Size(max=80) String demoSubject,@Size(max=80) String demoLevel,
                            @Size(max=120) String paidTitle,@DecimalMin("0.01") @Digits(integer=7,fraction=2) java.math.BigDecimal paidPrice,
                            @Size(max=120) String sessionTitle,@Size(max=80) String sessionSubject) {}
    public record CohortInput(@NotBlank @Size(max=120) String title,@NotBlank @Size(max=100) String timezone,
        @Min(2) @Max(26) int sessions,@NotNull @jakarta.validation.Valid SlotInput first) {}
    public record CohortEnrollment(@NotNull @Size(max=1000) String goals,@NotBlank @Size(max=100) String timezone) {}
    public record RosterEnrollment(@NotBlank @Email @Size(max=254) String email) {}
    public record DemoDetails(@NotBlank @Size(max=80) String subject,@NotBlank @Size(max=80) String level) {}
    /** Optional replacing identifies a booking to reschedule atomically; timezone is an IANA zone ID. */
    public record BookInput(@NotBlank String slotId,@NotNull @Size(max=1000) String goals,@NotBlank @Size(max=100) String timezone,
                            String replacing,@Size(max=100) String demoCampaign) {}
    static final String TEACHERS="SELECT t.id,t.owner_id AS \"ownerId\",u.name,t.subject,t.bio,t.languages,t.photo_url AS \"photoUrl\" FROM teacher t JOIN app_user u ON u.id=t.owner_id";
    private static final String BOOKED="(SELECT COUNT(*) FROM booking b WHERE b.slot_id=s.id AND b.status='confirmed')";
    private static final String HELD="""
        (SELECT COUNT(*) FROM checkout_order h WHERE h.live_slot_id=s.id AND h.status='pending'
            AND h.seat_hold_until > (EXTRACT(EPOCH FROM CURRENT_TIMESTAMP) * 1000))
        """;
    private static final String ACTIVE_LIVE_OFFER = "s.offer_price < s.paid_price AND s.offer_starts_at <= EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)*1000"
        + " AND s.offer_ends_at > EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)*1000 AND s.start_at > EXTRACT(EPOCH FROM CURRENT_TIMESTAMP)*1000";
    private static final String LIVE_OFFER_PRICE = "CASE WHEN "+ACTIVE_LIVE_OFFER+" THEN s.offer_price END";
    private static final String LIVE_OFFER_FIELDS = LIVE_OFFER_PRICE+" AS \"offerPrice\",CASE WHEN "+ACTIVE_LIVE_OFFER+" THEN s.offer_ends_at END AS \"offerEndsAt\"";

    private static final String SLOT_FIELDS="SELECT s.id,s.teacher_id AS \"teacherId\",s.start_at AS start,s.end_at AS \"end\",s.closed,s.capacity,s.platform_organized AS \"platformOrganized\",s.cohort_id AS \"cohortId\",c.title AS \"cohortTitle\",s.session_title AS \"sessionTitle\",COALESCE(s.demo_subject,s.session_subject,profile.subject) AS subject,s.demo_subject AS \"demoSubject\",s.demo_level AS \"demoLevel\",s.paid_title AS \"paidTitle\",s.paid_price AS \"paidPrice\","+LIVE_OFFER_FIELDS+",s.capacity-"+BOOKED+"-"+HELD+" AS \"seatsRemaining\"";
    private static final String SLOT_FROM=" FROM live_slot s JOIN teacher profile ON profile.id=s.teacher_id LEFT JOIN live_cohort c ON c.id=s.cohort_id";
    static final String SLOTS=SLOT_FIELDS+SLOT_FROM;
    private static final String PRIVATE_SLOTS=SLOT_FIELDS+",s.meeting_url AS \"meetingUrl\",s.sikai_video AS \"sikaiVideo\""+SLOT_FROM;
    static final String BOOKINGS="SELECT b.id,b.slot_id AS \"slotId\",b.student_id AS \"studentId\",u.name AS \"studentName\",u.email AS \"studentEmail\",b.goals,b.timezone,b.status,b.joined_at AS \"joinedAt\",b.attendance,b.demo_campaign AS \"demoCampaign\" FROM booking b JOIN app_user u ON u.id=b.student_id";
    final Db db; private final CatalogService catalog;
    private final NotificationService notifications;
    private final ClassroomGateway classroom;
    private final VideoRoomGateway video;

    /** Share the database and catalog authorization rules with transactional live scheduling. */
    public LiveService(Db db,CatalogService catalog,NotificationService notifications,ClassroomGateway classroom,VideoRoomGateway video) { this.db=db; this.catalog=catalog; this.notifications=notifications; this.classroom=classroom; this.video=video; }

    /** List teacher profiles with names derived from their owning user accounts. */
    public Object teachers() { return db.list(TEACHERS+" ORDER BY u.name"); }

    /** List future slots with seats available, omitting meeting URLs. */
    public Object slots() {
        long now=System.currentTimeMillis();
        return db.list(SLOTS+" WHERE s.closed=FALSE AND s.start_at>? AND "+BOOKED+"+"+HELD+"<s.capacity "+"""
            AND NOT EXISTS (SELECT 1 FROM live_slot sibling WHERE sibling.cohort_id=s.cohort_id
              AND sibling.closed=FALSE AND sibling.start_at>? AND
              (SELECT COUNT(*) FROM booking b WHERE b.slot_id=sibling.id AND b.status='confirmed')>=sibling.capacity)
            ORDER BY s.start_at
            """,now,now);
    }

    /** Show the five nearest times plus the nearest open session for each other available subject. */
    public Object discovery(String subject) {
        if (subject!=null) catalog.classification(subject,null);
        long now = System.currentTimeMillis();
        return db.list("""
            WITH activity AS (
                SELECT s.teacher_id, COUNT(*) AS recent_bookings
                FROM booking b JOIN live_slot s ON s.id = b.slot_id
                WHERE b.status = 'confirmed' AND b.created_at >= ?
                GROUP BY s.teacher_id
            ), available AS (
            SELECT s.id AS "slotId", t.id AS "teacherId", u.name AS "teacherName",
                   COALESCE(s.demo_subject,s.session_subject,t.subject) AS subject,
                   COALESCE(s.paid_title,c.title,s.session_title) AS title,s.capacity,s.platform_organized AS "platformOrganized",
                   s.capacity-%s-%s AS "seatsRemaining",s.paid_price AS price,%s,
                   (s.demo_subject IS NOT NULL) AS demo,(s.cohort_id IS NOT NULL) AS series,
                   s.start_at AS "start", s.end_at AS "end", COALESCE(a.recent_bookings, 0) AS "recentBookings"
            FROM live_slot s
            JOIN teacher t ON t.id = s.teacher_id
            JOIN app_user u ON u.id = t.owner_id
            LEFT JOIN live_cohort c ON c.id=s.cohort_id
            LEFT JOIN activity a ON a.teacher_id = t.id
            WHERE s.closed = FALSE AND s.start_at > ?
              AND COALESCE(s.demo_subject,s.session_subject,t.subject)=COALESCE(?,s.demo_subject,s.session_subject,t.subject)
              AND %s+%s < s.capacity
              AND NOT EXISTS (
                  SELECT 1 FROM live_slot sibling WHERE sibling.cohort_id=s.cohort_id
                    AND sibling.closed=FALSE AND sibling.start_at>?
                    AND (sibling.start_at<s.start_at OR
                         (SELECT COUNT(*) FROM booking b WHERE b.slot_id=sibling.id AND b.status='confirmed')>=sibling.capacity)
              )
            ), ranked AS (
                SELECT available.*,
                       ROW_NUMBER() OVER (ORDER BY "start","slotId") AS chronological_rank,
                       ROW_NUMBER() OVER (PARTITION BY subject ORDER BY "start","slotId") AS subject_rank
                FROM available
            )
            SELECT "slotId","teacherId","teacherName",subject,title,capacity,"platformOrganized","seatsRemaining",price,"offerPrice","offerEndsAt",demo,series,
                   "start","end","recentBookings"
            FROM ranked WHERE chronological_rank<=5 OR subject_rank=1
            ORDER BY "start","slotId"
            """.formatted(BOOKED,HELD,LIVE_OFFER_FIELDS,BOOKED,HELD), now - Duration.ofDays(30).toMillis(), now, subject, now);
    }

    /**
     * Validate teaching privileges, taxonomy and photo data before inserting or updating the
     * principal's unique profile.
     */
    @Transactional public Object saveTeacher(TeacherInput input,AuthService.User user) {
        catalog.instructor(user); catalog.classification(input.subject,null); lock();
        String photo=input.photoUrl;
        Db.require(photo==null || photo.isEmpty() || photo.matches("^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$"),BAD_REQUEST,"Invalid teacher photo");
        var rows=db.list("SELECT id FROM teacher WHERE owner_id=?",user.id());
        String id=rows.isEmpty()?Db.id():(String)rows.get(0).get("id");
        if(rows.isEmpty()) db.update("INSERT INTO teacher(id,owner_id,subject,bio,languages,photo_url) VALUES (?,?,?,?,?,?)",id,user.id(),input.subject,input.bio.trim(),input.languages.trim(),photo);
        else db.update("UPDATE teacher SET subject=?,bio=?,languages=?,photo_url=? WHERE id=?",input.subject,input.bio.trim(),input.languages.trim(),photo,id);
        return db.one(TEACHERS+" WHERE t.id=?",id);
    }

    /**
     * Serialize availability creation and reject invalid future times, overlapping owned slots or
     * existing participant bookings.
     */
    @Transactional public Object addSlot(SlotInput input,AuthService.User user) {
        catalog.instructor(user); lock();
        return slotDetails(createSlot(input,teacherId(user),null,false));
    }

    @Transactional public Object addCohort(CohortInput input,AuthService.User user) {
        catalog.instructor(user); lock();
        return createCohort(input,teacherId(user),false);
    }

    @Transactional public Object addPlatformSlot(String teacherId, SlotInput input, AuthService.User admin) {
        requireAdmin(admin); lock(); requireAssignedTeacher(teacherId);
        String id=createSlot(input,teacherId,null,true);
        db.update("UPDATE live_slot SET teacher_email_status='queued' WHERE id=?",id);
        return slotDetails(id);
    }

    @Transactional public Object addPlatformCohort(String teacherId, CohortInput input, AuthService.User admin) {
        requireAdmin(admin); lock(); requireAssignedTeacher(teacherId);
        return createCohort(input,teacherId,true);
    }

    public List<Map<String,Object>> platformSchedule(AuthService.User admin) {
        requireAdmin(admin);
        return db.list(SLOT_FIELDS+",s.teacher_email_status AS \"teacherEmailStatus\""+SLOT_FROM+
            " WHERE s.platform_organized=TRUE AND s.closed=FALSE AND s.end_at>? ORDER BY s.start_at,s.id",System.currentTimeMillis());
    }

    public Object assignableTeachers(AuthService.User admin) {
        requireAdmin(admin);
        return db.list("""
            SELECT t.id,t.subject,u.name FROM teacher t JOIN app_user u ON u.id=t.owner_id
            WHERE u.role='instructor' ORDER BY u.name,t.id
            """);
    }

    private void requireAssignedTeacher(String id) {
        Db.require(db.exists("SELECT t.id FROM teacher t JOIN app_user u ON u.id=t.owner_id WHERE t.id=? AND u.role='instructor'",id),
            BAD_REQUEST,"Choose an instructor with a live teaching profile");
    }

    private void requireAdmin(AuthService.User user) {
        Db.require(user!=null && user.role().equals("admin"),FORBIDDEN,"Administrator access required");
    }

    private Object createCohort(CohortInput input,String teacher,boolean platform) {
        Db.require(input.first.demoSubject==null && input.first.demoLevel==null && input.first.paidPrice==null &&
            input.first.paidTitle==null,BAD_REQUEST,"Publish demo and paid classes as individual sessions");
        var zone=zone(input.timezone);
        String cohort=Db.id();
        db.update("INSERT INTO live_cohort(id,teacher_id,title,timezone) VALUES (?,?,?,?)",cohort,teacher,input.title.trim(),zone.getId());
        var first=Instant.ofEpochMilli(input.first.start).atZone(zone);
        for(int week=0;week<input.sessions;week++) {
            var slot=input.first;
            createSlot(new SlotInput(first.plusWeeks(week).toInstant().toEpochMilli(),slot.minutes,slot.meetingUrl,slot.capacity,slot.sikaiVideo,null,null,null,null,null,slot.sessionSubject),teacher,cohort,platform);
        }
        return Map.of("id",cohort);
    }

    private String teacherId(AuthService.User user) {
        return db.one("SELECT id FROM teacher WHERE owner_id=?",user.id()).get("id").toString();
    }

    private ZoneId zone(String value) {
        try { return ZoneId.of(value); }
        catch(java.time.DateTimeException e) { throw new org.springframework.web.server.ResponseStatusException(BAD_REQUEST,"Choose a valid time zone"); }
    }

    private String createSlot(SlotInput input,String tid,String cohortId,boolean platform) {
        safeUrl(input.meetingUrl);
        var teacher=db.one("SELECT owner_id,subject FROM teacher WHERE id=?",tid);
        boolean demo=input.demoSubject!=null;
        String subject=demo?input.demoSubject:input.sessionSubject;
        if(subject!=null) catalog.classification(subject,null);
        else subject=(String)teacher.get("subject");
        boolean paid=input.paidPrice!=null;
        Db.require(!paid || !demo && input.paidTitle!=null && !input.paidTitle.isBlank(),BAD_REQUEST,"Enter a title for the paid session");
        Db.require(paid || input.paidTitle==null,BAD_REQUEST,"Enter a price for the paid session");
        if (demo) {
            Db.require(input.demoLevel!=null && !input.demoLevel.isBlank(),BAD_REQUEST,"Enter a grade or skill level for the demo");
        } else Db.require(input.demoLevel==null,BAD_REQUEST,"Choose a demo subject first");
        var durations=demo?Set.of(15,30):Set.of(30,45,60,90);
        Db.require(input.start>System.currentTimeMillis() && input.start<System.currentTimeMillis()+366L*86400000 && durations.contains(input.minutes),
            BAD_REQUEST,demo?"Choose a future date within a year and a 15 or 30 minute demo":"Choose a future date within a year and duration 30, 45, 60 or 90 minutes");
        long end=input.start+input.minutes*60000L;
        Db.require(!db.exists("SELECT id FROM live_slot WHERE teacher_id=? AND closed=FALSE AND start_at<? AND end_at>?",tid,end,input.start),CONFLICT,"Availability overlaps another slot");
        Db.require(!busy(teacher.get("owner_id").toString(),input.start,end,"",""),CONFLICT,"The teacher already has a booking at this time");
        int capacity=input.capacity==null?1:input.capacity;
        boolean sikaiVideo=Boolean.TRUE.equals(input.sikaiVideo);
        Db.require(!sikaiVideo || video.configured(),SERVICE_UNAVAILABLE,"Sikai Video is not configured");
        Db.require(!sikaiVideo || input.meetingUrl.isBlank(),BAD_REQUEST,"Choose Sikai Video or a meeting link");
        String id=Db.id(); db.update("""
            INSERT INTO live_slot(id,teacher_id,start_at,end_at,meeting_url,capacity,sikai_video,cohort_id,demo_subject,demo_level,paid_title,paid_price,session_title,session_subject,platform_organized)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,id,tid,input.start,end,input.meetingUrl.trim(),capacity,sikaiVideo,cohortId,input.demoSubject,demo?input.demoLevel.trim():null,
            paid?input.paidTitle.trim():null,input.paidPrice,input.sessionTitle==null || input.sessionTitle.isBlank()?null:input.sessionTitle.trim(),subject,platform);
        return id;
    }

    @Transactional public void convertToDemo(String id,DemoDetails input,AuthService.User user) {
        lock();
        slotOwner(id,user);
        catalog.classification(input.subject,null);
        var slot=db.one("SELECT start_at,end_at,closed,cohort_id,demo_subject,paid_price FROM live_slot WHERE id=?",id);
        long start=((Number)slot.get("start_at")).longValue();
        long duration=((Number)slot.get("end_at")).longValue()-start;
        Db.require(start>System.currentTimeMillis() && Boolean.FALSE.equals(slot.get("closed")) &&
            slot.get("cohort_id")==null && slot.get("demo_subject")==null && slot.get("paid_price")==null && Set.of(900_000L,1_800_000L).contains(duration),
            CONFLICT,"Choose an upcoming standalone 15- or 30-minute slot");
        Db.require(!db.exists("SELECT id FROM booking WHERE slot_id=?",id),CONFLICT,"Publish a new demo time for a slot with booking history");
        db.update("UPDATE live_slot SET demo_subject=?,demo_level=?,session_subject=? WHERE id=?",input.subject,input.level.trim(),input.subject,id);
    }

    /** Close an owned slot while retaining booking history; confirmed bookings block withdrawal. */
    @Transactional public void removeSlot(String id,AuthService.User user) {
        lock(); slotOwner(id,user);
        Db.require(!db.exists("SELECT id FROM booking WHERE slot_id=? AND status='confirmed'",id),CONFLICT,"Cancel active bookings first");
        Db.require(!db.exists("SELECT id FROM checkout_order WHERE live_slot_id=? AND status='pending' AND seat_hold_until>?",
            id,System.currentTimeMillis()),CONFLICT,"A student is checking out for this session");
        db.update("UPDATE live_slot SET closed=TRUE WHERE id=?",id);
    }

    /** Serialize and authorize a meeting-link change before persisting a validated HTTPS URL. */
    @Transactional public void meeting(String id,String url,AuthService.User user) {
        lock(); slotOwner(id,user); safeUrl(url);
        var slot=db.one("SELECT meeting_url,sikai_video FROM live_slot WHERE id=?",id);
        Db.require(!Boolean.TRUE.equals(slot.get("sikai_video")),CONFLICT,"This class uses Sikai Video");
        String before=slot.get("meeting_url").toString();
        db.update("UPDATE live_slot SET meeting_url=?,board_revision=board_revision+1 WHERE id=?",url.trim(),id);
        if(!before.equals(url.trim())) for(var booking:db.list("SELECT id FROM booking WHERE slot_id=? AND status='confirmed'",id)) notifications.liveEvent(booking.get("id").toString(),"meeting_updated",Db.id(),user.id());
    }

    /**
     * Lock scheduling, authorize any replacement and check both participants' conflicts before
     * inserting. A replacement cancellation and new booking commit atomically or roll back together.
     */
    @Transactional public String book(BookInput input,AuthService.User user) {
        lock(); zone(input.timezone);
        return bookSlot(input,user,null);
    }

    @Transactional public Object enrollCohort(String cohortId,CohortEnrollment input,AuthService.User user) {
        lock(); zone(input.timezone);
        Db.require("student".equals(user.role()),FORBIDDEN,"Only students can enroll in a series");
        db.one("SELECT id FROM live_cohort WHERE id=?",cohortId);
        return enrollUpcoming(cohortId,input,user);
    }

    @Transactional public Object enrollRosterStudent(String cohortId,RosterEnrollment input,AuthService.User teacher) {
        catalog.instructor(teacher); lock();
        var cohort=db.one("""
            SELECT c.timezone,t.owner_id FROM live_cohort c JOIN teacher t ON t.id=c.teacher_id WHERE c.id=?
            """,cohortId);
        Db.require(teacher.id().equals(cohort.get("owner_id")),FORBIDDEN,"Only the series teacher can enroll students");
        var student=db.one("SELECT id,email,name,role FROM app_user WHERE email=? AND role='student'",
            input.email.trim().toLowerCase(Locale.ROOT));
        var learner=new AuthService.User(student.get("id").toString(),student.get("name").toString(),
            student.get("email").toString(),"student");
        var past=db.list("SELECT timezone FROM booking WHERE student_id=? ORDER BY created_at DESC LIMIT 1",learner.id());
        String timezone=past.isEmpty()?cohort.get("timezone").toString():past.get(0).get("timezone").toString();
        return enrollUpcoming(cohortId,new CohortEnrollment("",timezone),learner);
    }

    private Object enrollUpcoming(String cohortId,CohortEnrollment input,AuthService.User user) {
        Db.require(!db.exists("SELECT 1 FROM live_cohort_enrollment WHERE cohort_id=? AND student_id=?",cohortId,user.id()),
            CONFLICT,"You are already enrolled in this series");
        var slots=db.list("SELECT id FROM live_slot WHERE cohort_id=? AND closed=FALSE AND start_at>? ORDER BY start_at",cohortId,System.currentTimeMillis());
        Db.require(!slots.isEmpty(),CONFLICT,"This series has no upcoming sessions");
        for(var slot:slots) bookSlot(new BookInput(slot.get("id").toString(),input.goals,input.timezone,null,null),user,cohortId);
        db.update("INSERT INTO live_cohort_enrollment(cohort_id,student_id) VALUES (?,?)",cohortId,user.id());
        return Map.of("sessions",slots.size());
    }

    private String bookSlot(BookInput input,AuthService.User user,String cohortId) {
        var slot=db.one("SELECT s.*,t.owner_id FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=?",input.slotId);
        Db.require(slot.get("paid_price")==null,CONFLICT,"Use checkout to book this paid session");
        Db.require(Objects.equals(slot.get("cohort_id"),cohortId),CONFLICT,"Enroll in the full series to book these sessions");
        long start=((Number)slot.get("start_at")).longValue(),end=((Number)slot.get("end_at")).longValue();
        Db.require(start>System.currentTimeMillis() && !Boolean.TRUE.equals(slot.get("closed")),CONFLICT,"Slot is closed or has started");
        String owner=(String)slot.get("owner_id"); Db.require(!owner.equals(user.id()),CONFLICT,"You cannot book your own class");
        String replacing=input.replacing==null?"":input.replacing;
        String subject=(String)slot.get("demo_subject");
        Map<String,Object> previous=null;
        if(!replacing.isEmpty()) {
            var old=participant(replacing,user);
            previous=old;
            Db.require(old.get("cohort_id")==null,CONFLICT,"Ask your teacher to reschedule a series session");
            Db.require(old.get("student_id").equals(user.id()) && old.get("status").equals("confirmed") && ((Number)old.get("start_at")).longValue()>System.currentTimeMillis(),CONFLICT,"Only your upcoming confirmed bookings can be rescheduled");
            Db.require(!old.get("slot_id").equals(input.slotId),CONFLICT,"Choose a different slot");
            var priorSlot=db.one("SELECT demo_subject,paid_price FROM live_slot WHERE id=?",old.get("slot_id"));
            Db.require(priorSlot.get("paid_price")==null,CONFLICT,"Contact order support to change a paid booking");
            Db.require(Objects.equals(priorSlot.get("demo_subject"),subject),CONFLICT,"Choose a new time for the same class type and demo subject");
        }
        if(subject!=null) {
            Db.require("student".equals(user.role()),FORBIDDEN,"Sign in as a student to book a free demo");
            Db.require(!db.exists("""
                SELECT b.id FROM booking b JOIN live_slot s ON s.id=b.slot_id
                WHERE b.student_id=? AND s.demo_subject=? AND b.id<>?
                AND (b.status='confirmed' OR b.joined_at IS NOT NULL OR b.attendance='present')
                """,user.id(),subject,replacing),CONFLICT,"You already booked a free demo for this subject");
        }
        int booked=((Number)db.one("SELECT COUNT(*) AS total FROM booking WHERE slot_id=? AND status='confirmed'",input.slotId).get("total")).intValue();
        Db.require(booked<((Number)slot.get("capacity")).intValue(),CONFLICT,"Slot already booked or full");
        Db.require(!busy(user.id(),start,end,replacing,"") && !busy(owner,start,end,replacing,input.slotId),CONFLICT,"Booking overlaps another class for you or the teacher");
        if(!replacing.isEmpty()) db.update("UPDATE booking SET status='cancelled' WHERE id=?",replacing);
        String campaign=subject==null?null:previous!=null?(String)previous.get("demo_campaign"):input.demoCampaign;
        String id=Db.id(); db.update("INSERT INTO booking(id,slot_id,student_id,goals,timezone,status,created_at,demo_campaign) VALUES (?,?,?,?,?,'confirmed',?,?)",id,input.slotId,user.id(),input.goals.trim(),input.timezone,System.currentTimeMillis(),campaign);
        notifications.liveEvent(id,replacing.isEmpty()?"live_booked":"live_rescheduled",id,user.id());
        if(previous!=null && !owner.equals(previous.get("owner_id"))) notifications.liveEvent(replacing,"live_cancelled",id+"-previous",user.id());
        return id;
    }

    /**
     * Check overlapping confirmed classes across both student and teacher roles, excluding a booking
     * being replaced.
     */
    private boolean busy(String user,long start,long end,String exclude,String teachingSlot) {
        return db.exists("SELECT b.id FROM booking b JOIN live_slot s ON s.id=b.slot_id JOIN teacher t ON t.id=s.teacher_id WHERE b.status='confirmed' AND b.id<>? AND s.start_at<? AND s.end_at>? AND (b.student_id=? OR (t.owner_id=? AND s.id<>?))",exclude,end,start,user,user,teachingSlot);
    }

    public Object offer(String id, AuthService.User user) {
        slotManager(id,user);
        return db.one("SELECT offer_price AS price,offer_starts_at AS \"startsAt\",offer_ends_at AS \"endsAt\" FROM live_slot WHERE id=? AND paid_price IS NOT NULL",id);
    }

    @Transactional public void updateOffer(String id, CatalogService.OfferInput offer, AuthService.User user) {
        lock(); slotManager(id,user);
        var slot = paidSession(id);
        long now = System.currentTimeMillis();
        Db.require(!slot.closed() && slot.start()>now,CONFLICT,"Only upcoming paid classes can have offers");
        if (offer.price()!=null) {
            Db.require(offer.price().compareTo(slot.regularPrice())<0,BAD_REQUEST,"Offer price must be lower than the regular price");
            Db.require(offer.startsAt()!=null && offer.endsAt()!=null && offer.startsAt()<offer.endsAt()
                && offer.endsAt()>now && offer.endsAt()<=slot.start(),BAD_REQUEST,"Choose an offer window that ends by the class start");
        }
        db.update("UPDATE live_slot SET offer_price=?,offer_starts_at=?,offer_ends_at=? WHERE id=?",
            offer.price(),offer.price()==null?null:offer.startsAt(),offer.price()==null?null:offer.endsAt(),id);
    }

    void lockSchedule() { lock(); }

    record PaidSession(String id,String title,java.math.BigDecimal price,java.math.BigDecimal regularPrice,long start,long end,int capacity,String owner,boolean closed) {}

    PaidSession paidSession(String id) {
        var row=db.one("""
            SELECT s.id,s.paid_title,s.paid_price,COALESCE(%s,s.paid_price) AS price,s.start_at,s.end_at,s.capacity,s.closed,t.owner_id
            FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=? AND s.paid_price IS NOT NULL
            """.formatted(LIVE_OFFER_PRICE),id);
        return new PaidSession(id,(String)row.get("paid_title"),(java.math.BigDecimal)row.get("price"),(java.math.BigDecimal)row.get("paid_price"),
            ((Number)row.get("start_at")).longValue(),((Number)row.get("end_at")).longValue(),
            ((Number)row.get("capacity")).intValue(),(String)row.get("owner_id"),Boolean.TRUE.equals(row.get("closed")));
    }

    boolean paidSeatAvailable(PaidSession slot,AuthService.User user,String orderId) {
        if (slot.closed() || slot.start()<=System.currentTimeMillis() || slot.owner().equals(user.id()) ||
            busy(user.id(),slot.start(),slot.end(),"","") || busy(slot.owner(),slot.start(),slot.end(),"",slot.id())) return false;
        if (db.exists("""
            SELECT o.id FROM checkout_order o JOIN live_slot s ON s.id=o.live_slot_id
            WHERE o.user_id=? AND o.id<>? AND o.status='pending' AND o.seat_hold_until>?
              AND s.start_at<? AND s.end_at>?
            """,user.id(),orderId,System.currentTimeMillis(),slot.end(),slot.start())) return false;
        var booked=db.one("""
            SELECT (SELECT COUNT(*) FROM booking WHERE slot_id=? AND status='confirmed') +
                   (SELECT COUNT(*) FROM checkout_order WHERE live_slot_id=? AND id<>? AND status='pending' AND seat_hold_until>?) AS used
            """,slot.id(),slot.id(),orderId,System.currentTimeMillis());
        return ((Number)booked.get("used")).intValue()<slot.capacity();
    }

    void validateBookingTimezone(String timezone) { zone(timezone); }

    String confirmPaidSeat(PaidSession slot,AuthService.User user,String goals,String timezone,String orderId) {
        if (!paidSeatAvailable(slot,user,orderId)) return null;
        String id=Db.id();
        db.update("""
            INSERT INTO booking(id,slot_id,student_id,goals,timezone,status,created_at) VALUES(?,?,?,?,?,'confirmed',?)
            """,id,slot.id(),user.id(),goals,timezone,System.currentTimeMillis());
        notifications.liveEvent(id,"live_booked",id,user.id());
        return id;
    }

    /** Load participant-only bookings and attach their messages and private slot details. */
    public Object bookings(AuthService.User user) {
        var rows=db.list(BOOKINGS+" JOIN live_slot s ON s.id=b.slot_id JOIN teacher t ON t.id=s.teacher_id WHERE b.student_id=? OR t.owner_id=? ORDER BY s.start_at",user.id(),user.id());
        for(var row:rows) {
            row.put("messages",messages((String)row.get("id")));
            row.put("slot",slotDetails((String)row.get("slotId")));
        }
        return rows;
    }

    private Map<String,Object> slotDetails(String id) {
        var slot=db.one(PRIVATE_SLOTS+" WHERE s.id=?",id);
        setClassroomAvailability(slot);
        return slot;
    }

    public String join(String slotId,AuthService.User user) {
        var slot=joinableSlot(slotId,user);
        boolean instructor=user.id().equals(slot.get("owner_id"));
        long now=System.currentTimeMillis();
        long end=((Number)slot.get("end_at")).longValue();
        String url=slot.get("meeting_url").toString();
        Db.require(!Boolean.TRUE.equals(slot.get("sikai_video")),CONFLICT,"Join this class from the Sikai classroom");
        String result=url.isBlank()?classroom.join(slotId,slot.get("subject").toString(),user,instructor,end-now):url;
        if (!instructor) markJoined(slotId,slot.get("start_at"),user);
        return result;
    }

    public Object videoCredentials(String slotId,AuthService.User user) {
        var slot=joinableSlot(slotId,user);
        Db.require(Boolean.TRUE.equals(slot.get("sikai_video")),CONFLICT,"This class does not use Sikai Video");
        boolean instructor=user.id().equals(slot.get("owner_id"));
        var result=video.credentials(slotId,user,instructor,((Number)slot.get("end_at")).longValue());
        if (!instructor) markJoined(slotId,slot.get("start_at"),user);
        return result;
    }

    private void markJoined(String slotId,Object scheduledStart,AuthService.User user) {
        db.update("""
            UPDATE booking SET joined_at=? WHERE slot_id=? AND student_id=? AND status='confirmed' AND joined_at IS NULL
            AND EXISTS (SELECT 1 FROM live_slot WHERE id=? AND start_at=? AND closed=FALSE)
            """,System.currentTimeMillis(),slotId,user.id(),slotId,scheduledStart);
    }

    @Transactional public void markAttendance(String bookingId,String status,AuthService.User user) {
        lock();
        var booking=participant(bookingId,user);
        Db.require(user.id().equals(booking.get("owner_id")),FORBIDDEN,"Only the class teacher can mark attendance");
        Db.require("confirmed".equals(booking.get("status")) && ((Number)booking.get("start_at")).longValue()<=System.currentTimeMillis(),
            CONFLICT,"Attendance opens when the session starts");
        Db.require(status.isEmpty() || Set.of("present","absent","excused").contains(status),BAD_REQUEST,"Choose a valid attendance status");
        db.update("UPDATE booking SET attendance=? WHERE id=?",status.isEmpty()?null:status,bookingId);
    }

    @Transactional public void rescheduleSession(String id,long start,AuthService.User user) {
        lock(); slotManager(id,user);
        var slot=db.one("SELECT s.*,t.owner_id FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=?",id);
        long now=System.currentTimeMillis(), before=((Number)slot.get("start_at")).longValue();
        Db.require(!Boolean.TRUE.equals(slot.get("closed")) && before>now,
            CONFLICT,"Only upcoming sessions can be rescheduled");
        Db.require(start>now && start<now+Duration.ofDays(366).toMillis(),BAD_REQUEST,"Choose a future date within one year");
        if (start==before) return;
        Db.require(!db.exists("SELECT id FROM checkout_order WHERE live_slot_id=? AND status='pending' AND seat_hold_until>?",
            id,now),CONFLICT,"A student is checking out. Try changing the schedule after checkout finishes.");
        long end=start+((Number)slot.get("end_at")).longValue()-before;
        Db.require(!db.exists("SELECT id FROM live_slot WHERE teacher_id=? AND id<>? AND closed=FALSE AND start_at<? AND end_at>?",
            slot.get("teacher_id"),id,end,start) && !busy(slot.get("owner_id").toString(),start,end,"",id),CONFLICT,"This time overlaps another class for the teacher");
        var bookings=db.list("SELECT id,student_id FROM booking WHERE slot_id=? AND status='confirmed'",id);
        for (var booking:bookings) {
            Db.require(!busy(booking.get("student_id").toString(),start,end,booking.get("id").toString(),""),
                CONFLICT,"This time overlaps another class for an enrolled student");
        }
        db.update("UPDATE live_slot SET start_at=?,end_at=?,board_revision=board_revision+1 WHERE id=?",start,end,id);
        db.update("UPDATE booking SET joined_at=NULL WHERE slot_id=? AND status='confirmed'",id);
        db.update("DELETE FROM live_class_reminder WHERE booking_id IN (SELECT id FROM booking WHERE slot_id=?)",id);
        for (var booking:bookings) notifications.liveEvent(booking.get("id").toString(),"live_rescheduled",Db.id(),user.id());
    }

    private Map<String,Object> joinableSlot(String slotId,AuthService.User user) {
        var slot=db.one("SELECT s.*,t.owner_id,t.subject FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=?",slotId);
        boolean instructor=user.id().equals(slot.get("owner_id"));
        Db.require(instructor || db.exists("SELECT id FROM booking WHERE slot_id=? AND student_id=? AND status='confirmed'",slotId,user.id()),FORBIDDEN,"A confirmed booking is required");
        long now=System.currentTimeMillis();
        long start=((Number)slot.get("start_at")).longValue(),end=((Number)slot.get("end_at")).longValue();
        Db.require(!Boolean.TRUE.equals(slot.get("closed")) && now<end,CONFLICT,"This classroom is closed");
        boolean instructorHasLink=instructor && !slot.get("meeting_url").toString().isBlank();
        Db.require(instructorHasLink || now>=start-Duration.ofMinutes(5).toMillis(),CONFLICT,"The classroom opens five minutes before the scheduled start");
        return slot;
    }

    /** Serialize cancellation and permit it only for a participant's upcoming confirmed booking. */
    @Transactional public void cancel(String id,AuthService.User user) {
        lock(); var booking=participant(id,user);
        Db.require(!db.exists("SELECT id FROM checkout_order WHERE booking_id=?",id),CONFLICT,"Contact order support to cancel a paid booking");
        Db.require(booking.get("status").equals("confirmed") && ((Number)booking.get("start_at")).longValue()>System.currentTimeMillis(),CONFLICT,"Only upcoming confirmed classes can be cancelled");
        db.update("UPDATE booking SET status='cancelled' WHERE id=?",id);
        notifications.liveEvent(id,"live_cancelled",id,user.id());
    }

    /** Serialize conversation writes and persist text only for a participant of a confirmed booking. */
    @Transactional public Object message(String id,String text,AuthService.User user) {
        lock(); var booking=participant(id,user); Db.require(booking.get("status").equals("confirmed"),CONFLICT,"Booking is not confirmed");
        Db.require(text!=null && !text.trim().isEmpty() && text.length()<=500,BAD_REQUEST,"Enter 1..500 message characters");
        String mid=Db.id(); long now=System.currentTimeMillis(); db.update("INSERT INTO class_message(id,booking_id,sender_id,text,sent_at) VALUES (?,?,?,?,?)",mid,id,user.id(),text.trim(),now);
        notifications.liveEvent(id,"live_message",mid,user.id());
        return Map.of("id",mid,"senderId",user.id(),"senderName",user.name(),"text",text.trim(),"sentAt",now);
    }

    /**
     * Read chronologically ordered conversation entries; callers must authorize participation before
     * using this query.
     */
    public List<Map<String,Object>> messages(String id) { return db.list("SELECT m.id,m.sender_id AS \"senderId\",u.name AS \"senderName\",m.text,m.sent_at AS \"sentAt\" FROM class_message m JOIN app_user u ON u.id=m.sender_id WHERE m.booking_id=? ORDER BY m.sent_at,m.id",id); }

    /** Load persisted booking/class details and reject users who are neither its student nor its teacher. */
    public Map<String,Object> participant(String id,AuthService.User user) {
        var b=db.one("SELECT b.*,s.start_at,s.end_at,s.meeting_url,s.cohort_id,t.owner_id,t.subject,u.name AS teacher_name FROM booking b JOIN live_slot s ON s.id=b.slot_id JOIN teacher t ON t.id=s.teacher_id JOIN app_user u ON u.id=t.owner_id WHERE b.id=?",id);
        Db.require(user.id().equals(b.get("student_id")) || user.id().equals(b.get("owner_id")),FORBIDDEN,"Booking participants only"); return b;
    }

    /** List teaching availability and meeting links only for the current instructor owner. */
    public Object ownSlots(AuthService.User user) {
        catalog.instructor(user);
        var slots=db.list(PRIVATE_SLOTS+" WHERE profile.owner_id=? ORDER BY s.start_at",user.id());
        slots.forEach(this::setClassroomAvailability);
        return slots;
    }

    private void setClassroomAvailability(Map<String,Object> slot) {
        slot.put("classroomAvailable",Boolean.TRUE.equals(slot.get("sikaiVideo")) ? video.configured()
            : !slot.get("meetingUrl").toString().isBlank() || classroom.configured());
    }

    /** Require teaching privileges and verify the principal owns the slot's teacher profile. */
    private void slotManager(String id,AuthService.User user) {
        if (user!=null && user.role().equals("admin") && db.exists("SELECT id FROM live_slot WHERE id=? AND platform_organized=TRUE",id)) return;
        slotOwner(id,user);
    }
    private void slotOwner(String id,AuthService.User user) { catalog.instructor(user); Db.require(db.exists("SELECT s.id FROM live_slot s JOIN teacher t ON t.id=s.teacher_id WHERE s.id=? AND t.owner_id=?",id,user.id()),FORBIDDEN,"Only the slot owner can change it"); }

    /**
     * Acquire the shared database scheduling mutex inside a transaction to make conflict checks and
     * writes atomic across instances.
     */
    private void lock() { db.one("SELECT id FROM schedule_mutex WHERE id=1 FOR UPDATE"); }

    /** Allow an empty meeting link or a bounded HTTPS URL with a host and no embedded credentials. */
    private void safeUrl(String value) {
        Db.require(value!=null && value.length()<=2048,BAD_REQUEST,"Invalid meeting link"); if(value.isBlank()) return;
        try { var uri=URI.create(value.trim()); Db.require("https".equalsIgnoreCase(uri.getScheme()) && uri.getHost()!=null && uri.getUserInfo()==null,BAD_REQUEST,"Use an HTTPS meeting link without credentials"); }
        catch(IllegalArgumentException e) { throw new org.springframework.web.server.ResponseStatusException(BAD_REQUEST,"Invalid meeting link"); }
    }
}
