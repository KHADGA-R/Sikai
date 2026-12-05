package com.sikai;

import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.springframework.http.HttpStatus.*;

/** Authoritative line-item snapshots and atomic enrollment for single- and multi-course orders. */
@Service
public class CheckoutOrders {
    private final Db db;
    private final CatalogService catalog;
    private final NotificationService notifications;
    private final CouponService coupons;
    private final LiveService live;
    private static final String SELECT="SELECT id,order_number,course_id AS \"courseId\",course_title AS \"courseTitle\",subtotal,discount_amount AS \"discountAmount\",coupon_code AS \"couponCode\",amount,currency,status,created_at AS \"createdAt\",completed_at AS \"completedAt\",live_slot_id,booking_id,seat_hold_until FROM checkout_order";
    public CheckoutOrders(Db db,CatalogService catalog,NotificationService notifications,CouponService coupons,LiveService live) { this.db=db; this.catalog=catalog; this.notifications=notifications; this.coupons=coupons; this.live=live; }

    public List<Map<String,Object>> items(String orderId) {
        return db.list("SELECT course_id AS \"courseId\",course_title AS title,amount FROM checkout_order_item WHERE order_id=? ORDER BY course_id",orderId);
    }
    public Map<String,Object> owned(String id,AuthService.User user) {
        var order=db.one(SELECT+" WHERE id=? AND user_id=?",id,user.id()); order.put("items",items(id)); return describe(order);
    }

    private Map<String,Object> describe(Map<String,Object> order) {
        publicNumber(order);
        Object slotId=order.remove("live_slot_id"),bookingId=order.remove("booking_id"),hold=order.remove("seat_hold_until");
        if (slotId instanceof String id) {
            var slot=live.paidSession(id);
            var details=new LinkedHashMap<String,Object>();
            details.put("slotId",id);
            details.put("title",order.get("courseTitle"));
            details.put("start",slot.start());
            details.put("end",slot.end());
            details.put("bookingId",bookingId);
            details.put("holdUntil",hold);
            boolean confirmed=bookingId!=null && db.exists("SELECT id FROM booking WHERE id=? AND status='confirmed'",bookingId);
            details.put("bookingStatus",confirmed?"confirmed":bookingId!=null?"cancelled":
                "completed".equals(order.get("status"))?"needs_attention":"pending");
            order.put("liveSession",details);
        }
        return order;
    }

    public Object history(int page,boolean paidOnly,String search,String status,AuthService.User user) {
        Db.require(page>=0 && page<=10000,BAD_REQUEST,"Invalid page");
        String paid=" AND status='completed' AND EXISTS (SELECT 1 FROM checkout_payment p WHERE p.order_id=checkout_order.id AND p.status='completed')";
        String progress=" AND status='pending' AND EXISTS (SELECT 1 FROM checkout_payment p WHERE p.order_id=checkout_order.id AND p.status IN ('creating','pending'))";
        String refundExists="EXISTS (SELECT 1 FROM order_support_request r WHERE r.order_id=checkout_order.id AND r.kind='refund' AND r.status='refunded')";
        String filter=switch(status) {
            case "all" -> "";
            case "paid" -> paid+" AND NOT "+refundExists;
            case "in-progress" -> progress;
            case "refunded" -> " AND "+refundExists;
            default -> throw new org.springframework.web.server.ResponseStatusException(BAD_REQUEST,"Invalid order status");
        };
        String base=" WHERE user_id=?";
        String where=base+(paidOnly?paid:"")+filter;
        var args=new ArrayList<Object>(List.of(user.id()));
        search=search.strip().toLowerCase(Locale.ROOT);
        if (!search.isEmpty()) {
            where+=" AND (POSITION(? IN LOWER(course_title))>0 OR CAST(order_number AS VARCHAR)=? OR EXISTS (SELECT 1 FROM checkout_order_item i WHERE i.order_id=checkout_order.id AND POSITION(? IN LOWER(i.course_title))>0))";
            String number=search.replaceFirst("^sk-","").replace("-","").replaceFirst("^0+(?!$)","");
            Collections.addAll(args,search,number,search);
        }
        String sort=" ORDER BY created_at DESC,id DESC";
        long total=((Number)db.one("SELECT COUNT(*) AS total FROM checkout_order"+where,args.toArray()).get("total")).longValue();
        args.add(page*10);
        var rows=db.list(SELECT+where+sort+" LIMIT 10 OFFSET ?",args.toArray());
        rows.forEach(row -> addHistoryDetails(row,user));
        var attention=paidOnly?List.<Map<String,Object>>of():db.list(SELECT+base+progress+sort+" LIMIT 4",user.id());
        attention.stream().limit(3).forEach(row -> addHistoryDetails(row,user));
        return Map.of("orders",rows,"hasMore",total>(page+1)*10L,"total",total,
            "attention",attention.stream().limit(3).toList(),"moreAttention",attention.size()>3);
    }

    public Map<String,Object> historyDetail(String id,AuthService.User user) {
        var order=db.one(SELECT+" WHERE id=? AND user_id=?",id,user.id());
        addHistoryDetails(order,user);
        order.put("paymentAttempts",db.list("""
            SELECT id,provider,status,amount,currency,created_at AS "createdAt"
            FROM checkout_payment WHERE order_id=? ORDER BY created_at DESC,id DESC
            """,id));
        return order;
    }

    static String formatNumber(long number) {
        String digits=String.format(Locale.ROOT,"%08d",number);
        int split=digits.length()-4;
        return "SK-"+digits.substring(0,split)+"-"+digits.substring(split);
    }

    private Map<String,Object> publicNumber(Map<String,Object> order) {
        order.put("orderNumber",formatNumber(((Number)order.remove("order_number")).longValue()));
        return order;
    }

    Map<String,Object> supportOrder(long number) {
        var buyer=db.one("""
            SELECT u.id,u.name,u.email,u.role FROM checkout_order o JOIN app_user u ON u.id=o.user_id WHERE o.order_number=?
            """,number);
        var order=db.one(SELECT+" WHERE order_number=?",number);
        addHistoryDetails(order,new AuthService.User((String)buyer.get("id"),(String)buyer.get("name"),
            (String)buyer.get("email"),(String)buyer.get("role")));
        order.put("buyerEmail",buyer.get("email"));
        return order;
    }

    private void addHistoryDetails(Map<String,Object> order,AuthService.User user) {
        describe(order);
        String id=order.get("id").toString();
        order.put("items",db.list("""
            SELECT i.course_id AS "courseId",i.course_title AS title,i.amount,
                   EXISTS (SELECT 1 FROM enrollment e WHERE e.user_id=? AND e.course_id=i.course_id) AS enrolled
            FROM checkout_order_item i WHERE i.order_id=? ORDER BY i.course_id
            """,user.id(),id));
        var attempts=db.list("""
            SELECT id,provider,status,amount,currency,billing_country AS "billingCountry",
                   CASE WHEN status='completed' THEN transaction_id ELSE NULL END AS "paymentReference"
            FROM checkout_payment WHERE order_id=?
            ORDER BY CASE WHEN status='completed' THEN 0 WHEN status IN ('creating','pending') THEN 1 ELSE 2 END,
                     created_at DESC,id DESC LIMIT 1
            """,id);
        order.put("payment",attempts.isEmpty()?null:attempts.get(0));
        order.put("supportRequests",db.list("""
            SELECT id,kind,message,status,created_at AS "createdAt",reviewed_at AS "reviewedAt",
                   refunded_at AS "refundedAt",refund_reference AS "refundReference"
            FROM order_support_request WHERE order_id=? ORDER BY created_at DESC,id
            """,id));
    }
    @Transactional
    public Map<String,Object> create(List<Long> requested,AuthService.User user) {
        Db.require(requested!=null && !requested.isEmpty() && requested.size()<=20,BAD_REQUEST,"Choose between 1 and 20 courses");
        Db.require(requested.stream().allMatch(id->id!=null && id>0),BAD_REQUEST,"Invalid course selection");
        var ids=requested.stream().distinct().sorted().toList();
        String key="courses:"+ids.stream().map(Object::toString).collect(Collectors.joining(","));
        db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE",user.id());
        var existing=db.list("SELECT id,status FROM checkout_order WHERE user_id=? AND basket_key=?",user.id(),key);
        String id=existing.isEmpty()?Db.id():existing.get(0).get("id").toString();
        if(!existing.isEmpty() && ("completed".equals(existing.get(0).get("status")) || db.exists("SELECT id FROM checkout_payment WHERE order_id=? AND status IN ('creating','pending','completed')",id))) return owned(id,user);
        var courses=new ArrayList<Map<String,Object>>(); BigDecimal total=BigDecimal.ZERO;
        for(long courseId:ids) {
            db.one("SELECT id FROM course WHERE id=? FOR UPDATE",courseId);
            var course=catalog.course(courseId,user);
            Db.require(Boolean.TRUE.equals(course.get("published")),CONFLICT,"A selected course is not published");
            Db.require(!db.exists("SELECT user_id FROM enrollment WHERE user_id=? AND course_id=?",user.id(),courseId),CONFLICT,"You are already enrolled in "+course.get("title"));
            ensureNoOtherPayment(courseId,id,user);
            total=total.add(CatalogService.purchasePrice(course)); courses.add(course);
        }
        Db.require(total.compareTo(new BigDecimal("9999999999.99"))<=0,BAD_REQUEST,"Checkout total exceeds the maximum supported amount");
        String title=courses.size()==1?courses.get(0).get("title").toString():courses.size()+" Sikai courses";
        if(existing.isEmpty()) db.update("INSERT INTO checkout_order(id,user_id,course_id,course_title,amount,subtotal,currency,status,created_at,basket_key) VALUES (?,?,?,?,?,?,'USD','pending',?,?)",id,user.id(),ids.get(0),title,total,total,System.currentTimeMillis(),key);
        else { coupons.release(id); db.update("UPDATE checkout_order SET amount=?,subtotal=?,discount_amount=0,coupon_id=NULL,coupon_code=NULL,course_title=? WHERE id=?",total,total,title,id); db.update("DELETE FROM checkout_order_item WHERE order_id=?",id); }
        for(var course:courses) db.update("INSERT INTO checkout_order_item(order_id,course_id,course_title,amount) VALUES (?,?,?,?)",id,course.get("id"),course.get("title"),CatalogService.purchasePrice(course));
        return owned(id,user);
    }

    @Transactional
    public Map<String,Object> createLive(String slotId,String goals,String timezone,AuthService.User user) {
        Db.require("student".equals(user.role()),FORBIDDEN,"Sign in as a student to book this session");
        live.validateBookingTimezone(timezone);
        live.lockSchedule();
        db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE",user.id());
        var slot=live.paidSession(slotId);
        String key="live:"+slotId;
        var existing=db.list("SELECT id,status,seat_hold_until FROM checkout_order WHERE user_id=? AND basket_key=?",user.id(),key);
        String id=existing.isEmpty()?Db.id():(String)existing.get(0).get("id");
        long now=System.currentTimeMillis();
        if(!existing.isEmpty() && ("completed".equals(existing.get(0).get("status")) || hasActivePayment(id))) return owned(id,user);
        if(!existing.isEmpty() && ((Number)existing.get(0).get("seat_hold_until")).longValue()>now) {
            updateLivePrice(id,slot);
            return owned(id,user);
        }
        Db.require(live.paidSeatAvailable(slot,user,id),CONFLICT,"This class no longer has a seat available for you");
        long until=Math.min(slot.start(),now+900_000L);
        if(existing.isEmpty()) {
            db.update("""
                INSERT INTO checkout_order(id,user_id,course_title,amount,subtotal,discount_amount,currency,status,created_at,basket_key,
                                           live_slot_id,seat_hold_until,booking_goals,booking_timezone)
                VALUES(?,?,?,?,?,?,'USD','pending',?,?,?,?,?,?)
                """,id,user.id(),slot.title(),slot.price(),slot.regularPrice(),slot.regularPrice().subtract(slot.price()),now,key,slotId,until,goals.trim(),timezone);
        } else {
            db.update("UPDATE checkout_order SET seat_hold_until=?,booking_goals=?,booking_timezone=? WHERE id=?",until,goals.trim(),timezone,id);
            updateLivePrice(id,slot);
        }
        return owned(id,user);
    }

    private boolean hasActivePayment(String id) {
        return db.exists("SELECT id FROM checkout_payment WHERE order_id=? AND status IN ('creating','pending','completed')",id);
    }

    private void updateLivePrice(String id, LiveService.PaidSession slot) {
        db.update("UPDATE checkout_order SET amount=?,subtotal=?,discount_amount=? WHERE id=? AND amount<>?",
            slot.price(),slot.regularPrice(),slot.regularPrice().subtract(slot.price()),id,slot.price());
    }

    @Transactional public Map<String,Object> liveQuote(String orderId, AuthService.User user) {
        live.lockSchedule();
        db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE",user.id());
        var order=owned(orderId,user);
        if ("pending".equals(order.get("status")) && order.get("liveSession") instanceof Map<?,?> session && !hasActivePayment(orderId)) {
            var slot=live.paidSession(session.get("slotId").toString());
            updateLivePrice(orderId,slot);
            return owned(orderId,user);
        }
        return order;
    }

    void lockScheduleFor(String orderId,AuthService.User user) {
        if(db.exists("SELECT id FROM checkout_order WHERE id=? AND user_id=? AND live_slot_id IS NOT NULL",orderId,user.id()))
            live.lockSchedule();
    }

    public void checkSeatHold(String orderId,AuthService.User user) {
        var rows=db.list("SELECT seat_hold_until FROM checkout_order WHERE id=? AND user_id=? AND live_slot_id IS NOT NULL",orderId,user.id());
        if(!rows.isEmpty()) Db.require(rows.get(0).get("seat_hold_until") instanceof Number hold && hold.longValue()>System.currentTimeMillis(),
            CONFLICT,"The seat hold expired. Check the payment status or return to Live Classes.");
    }
    /** Called under the buyer lock before any new payment or free fulfillment. */
    public void validate(String orderId,AuthService.User user) {
        var order=owned(orderId,user);
        if(order.get("liveSession") instanceof Map<?,?> session) {
            checkSeatHold(orderId,user);
            var slot=live.paidSession(session.get("slotId").toString());
            Db.require(live.paidSeatAvailable(slot,user,orderId),CONFLICT,"This class no longer has a seat available for you");
            Db.require(slot.price().compareTo((BigDecimal)order.get("amount"))==0,CONFLICT,"The class price changed. Review the updated total before paying.");
            return;
        }
        var lines=items(orderId); BigDecimal total=BigDecimal.ZERO;
        Db.require(!lines.isEmpty(),CONFLICT,"Checkout has no courses");
        for(var item:lines) {
            long id=((Number)item.get("courseId")).longValue();
            var course=db.one("SELECT c.price,c.published,CASE WHEN "+CatalogService.ACTIVE_OFFER+" THEN c.offer_price END AS \"offerPrice\" FROM course c WHERE c.id=? FOR UPDATE",id);
            Db.require(Boolean.TRUE.equals(course.get("published")),CONFLICT,"A course is no longer available. Review your cart");
            Db.require(CatalogService.purchasePrice(course).compareTo((BigDecimal)item.get("amount"))==0,CONFLICT,"A course price changed. Return to your cart to review the new total");
            Db.require(!db.exists("SELECT user_id FROM enrollment WHERE user_id=? AND course_id=?",user.id(),id),CONFLICT,"A course is already in your learning library. Review your cart");
            ensureNoOtherPayment(id,orderId,user); total=total.add((BigDecimal)item.get("amount"));
        }
        Db.require(total.compareTo((BigDecimal)order.get("subtotal"))==0,CONFLICT,"Checkout total changed. Review your cart");
        Db.require(total.subtract((BigDecimal)order.get("discountAmount")).compareTo((BigDecimal)order.get("amount"))==0,CONFLICT,"Checkout discount changed. Review your total");
        coupons.validate(orderId,user);
    }
    private void ensureNoOtherPayment(long courseId,String orderId,AuthService.User user) {
        Db.require(!db.exists("SELECT p.id FROM checkout_payment p JOIN checkout_order o ON o.id=p.order_id JOIN checkout_order_item i ON i.order_id=o.id WHERE o.user_id=? AND i.course_id=? AND o.id<>? AND p.status IN ('creating','pending')",user.id(),courseId,orderId),CONFLICT,"Another checkout with this course has a payment in progress. Resume it from your cart");
    }
    /** Caller holds the buyer lock; all items and the receipt commit in the same transaction. */
    public void fulfill(String orderId,AuthService.User user) {
        var order=db.one("SELECT live_slot_id,booking_goals,booking_timezone FROM checkout_order WHERE id=? AND user_id=?",orderId,user.id());
        if(order.get("live_slot_id") instanceof String id) {
            String booking=live.confirmPaidSeat(live.paidSession(id),user,(String)order.get("booking_goals"),(String)order.get("booking_timezone"),orderId);
            long completed=System.currentTimeMillis();
            db.update("UPDATE checkout_order SET status='completed',completed_at=?,booking_id=?,seat_hold_until=NULL WHERE id=?",
                completed,booking,orderId);
            if(booking==null) {
                db.update("""
                    INSERT INTO order_support_request(id,order_id,kind,message,created_at)
                    VALUES(?,?,'refund',?,?)
                    """,Db.id(),orderId,"Payment settled after the class could no longer be booked. Review the original charge.",completed);
            }
            return;
        }
        coupons.complete(orderId,user);
        for(var item:items(orderId)) {
            long courseId=((Number)item.get("courseId")).longValue();
            if(!db.exists("SELECT user_id FROM enrollment WHERE user_id=? AND course_id=?",user.id(),courseId)) {
                db.update("INSERT INTO enrollment(user_id,course_id) VALUES (?,?)",user.id(),courseId);
                notifications.enrolled(courseId,user);
            }
            db.update("DELETE FROM cart_item WHERE user_id=? AND course_id=?",user.id(),courseId);
        }
        db.update("UPDATE checkout_order SET status='completed',completed_at=? WHERE id=?",System.currentTimeMillis(),orderId);
    }
    public void reserveDiscount(String orderId,AuthService.User user) { coupons.reserve(orderId,user); }
    public void releaseDiscount(String orderId) { coupons.release(orderId); }
}
