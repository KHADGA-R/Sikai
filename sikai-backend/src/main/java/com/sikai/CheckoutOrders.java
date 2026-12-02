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
    private static final String SELECT="SELECT id,order_number,course_id AS \"courseId\",course_title AS \"courseTitle\",subtotal,discount_amount AS \"discountAmount\",coupon_code AS \"couponCode\",amount,currency,status,created_at AS \"createdAt\",completed_at AS \"completedAt\" FROM checkout_order";
    public CheckoutOrders(Db db,CatalogService catalog,NotificationService notifications,CouponService coupons) { this.db=db; this.catalog=catalog; this.notifications=notifications; this.coupons=coupons; }

    public List<Map<String,Object>> items(String orderId) {
        return db.list("SELECT course_id AS \"courseId\",course_title AS title,amount FROM checkout_order_item WHERE order_id=? ORDER BY course_id",orderId);
    }
    public Map<String,Object> owned(String id,AuthService.User user) {
        var order=db.one(SELECT+" WHERE id=? AND user_id=?",id,user.id()); order.put("items",items(id)); return publicNumber(order);
    }

    public Object history(int page,boolean paidOnly,AuthService.User user) {
        Db.require(page>=0 && page<=10000,BAD_REQUEST,"Invalid page");
        String paidFilter=paidOnly ? """
             AND status='completed' AND EXISTS (
                SELECT 1 FROM checkout_payment p WHERE p.order_id=checkout_order.id AND p.status='completed'
             )
            """ : "";
        var rows=db.list(SELECT+" WHERE user_id=?"+paidFilter+" ORDER BY created_at DESC,id DESC LIMIT 21 OFFSET ?",user.id(),page*20);
        rows.stream().limit(20).forEach(row -> addHistoryDetails(row,user));
        return Map.of("orders",rows.stream().limit(20).toList(),"hasMore",rows.size()>20);
    }

    public Map<String,Object> historyDetail(String id,AuthService.User user) {
        var order=db.one(SELECT+" WHERE id=? AND user_id=?",id,user.id());
        addHistoryDetails(order,user);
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
        publicNumber(order);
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
            total=total.add((BigDecimal)course.get("price")); courses.add(course);
        }
        Db.require(total.compareTo(new BigDecimal("9999999999.99"))<=0,BAD_REQUEST,"Checkout total exceeds the maximum supported amount");
        String title=courses.size()==1?courses.get(0).get("title").toString():courses.size()+" Sikai courses";
        if(existing.isEmpty()) db.update("INSERT INTO checkout_order(id,user_id,course_id,course_title,amount,subtotal,currency,status,created_at,basket_key) VALUES (?,?,?,?,?,?,'USD','pending',?,?)",id,user.id(),ids.get(0),title,total,total,System.currentTimeMillis(),key);
        else { coupons.release(id); db.update("UPDATE checkout_order SET amount=?,subtotal=?,discount_amount=0,coupon_id=NULL,coupon_code=NULL,course_title=? WHERE id=?",total,total,title,id); db.update("DELETE FROM checkout_order_item WHERE order_id=?",id); }
        for(var course:courses) db.update("INSERT INTO checkout_order_item(order_id,course_id,course_title,amount) VALUES (?,?,?,?)",id,course.get("id"),course.get("title"),course.get("price"));
        return owned(id,user);
    }
    /** Called under the buyer lock before any new payment or free fulfillment. */
    public void validate(String orderId,AuthService.User user) {
        var order=owned(orderId,user); var lines=items(orderId); BigDecimal total=BigDecimal.ZERO;
        Db.require(!lines.isEmpty(),CONFLICT,"Checkout has no courses");
        for(var item:lines) {
            long id=((Number)item.get("courseId")).longValue();
            var course=db.one("SELECT price,published FROM course WHERE id=? FOR UPDATE",id);
            Db.require(Boolean.TRUE.equals(course.get("published")),CONFLICT,"A course is no longer available. Review your cart");
            Db.require(((BigDecimal)course.get("price")).compareTo((BigDecimal)item.get("amount"))==0,CONFLICT,"A course price changed. Return to your cart to review the new total");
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
