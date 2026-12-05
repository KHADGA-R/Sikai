package com.sikai;

import java.math.BigDecimal;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import static org.springframework.http.HttpStatus.*;

@Service
public class RefundWorkflow {
    private final Db db;
    private final PaymentGateway payments;
    private final StripeGateway stripe;
    private final TransactionTemplate transactions;
    private final NotificationService notifications;

    public RefundWorkflow(Db db,PaymentGateway payments,StripeGateway stripe,TransactionTemplate transactions,NotificationService notifications) {
        this.db=db;
        this.payments=payments;
        this.stripe=stripe;
        this.transactions=transactions;
        this.notifications=notifications;
    }

    @Transactional
    public Object review(String id,boolean approved,AuthService.User admin) {
        var state=lock(id);
        Db.require("requested".equals(state.get("status")),CONFLICT,"This refund request has already been reviewed");
        String status="declined";
        if (approved) {
            var payment=charge(id);
            status=eligible(payment) ? "processing" : "needs_attention";
        }
        db.update("UPDATE order_support_request SET status=?,reviewed_by=?,reviewed_at=? WHERE id=?",
            status,admin.id(),System.currentTimeMillis(),id);
        return Map.of("status",status);
    }

    public Object reconcile(String id) {
        var state=db.one("SELECT status FROM order_support_request WHERE id=? AND kind='refund'",id);
        if ("refunded".equals(state.get("status"))) return Map.of("status","refunded");
        requireApproved(state);
        var payment=charge(id);
        Db.require(eligible(payment),CONFLICT,"This refund requires manual review");
        BigDecimal charged=(BigDecimal)payment.get("amount");
        var result="stripe".equals(payment.get("provider"))
            ? stripe.refundStatus((String)payment.get("transaction_id"),charged)
            : payments.esewaRefundStatus((String)payment.get("payment_id"),charged);
        return transactions.execute(transaction -> {
            var current=lock(id);
            if ("refunded".equals(current.get("status"))) return Map.of("status","refunded");
            requireApproved(current);
            String status=switch (result.status()) {
                case "FULL_REFUND" -> "refunded";
                case "COMPLETE" -> "processing";
                default -> "needs_attention";
            };
            if ("refunded".equals(status)) {
                db.update("UPDATE order_support_request SET status=?,refunded_at=?,refund_reference=? WHERE id=?",
                    status,System.currentTimeMillis(),result.transactionId(),id);
                notifications.refundConfirmed((String)payment.get("user_id"),id,
                    CheckoutOrders.formatNumber(((Number)payment.get("order_number")).longValue()),
                    payment.get("currency")+" "+charged.toPlainString());
            } else if ("needs_attention".equals(status)) {
                db.update("UPDATE order_support_request SET status=? WHERE id=?",status,id);
            } else {
                status=(String)current.get("status");
            }
            return Map.of("status",status);
        });
    }

    private Map<String,Object> lock(String id) {
        return db.one("SELECT status FROM order_support_request WHERE id=? AND kind='refund' FOR UPDATE",id);
    }

    private void requireApproved(Map<String,Object> state) {
        Db.require(Set.of("processing","needs_attention").contains(state.get("status")),CONFLICT,"Approve the refund request before checking the provider");
    }

    private Map<String,Object> charge(String id) {
        return db.one("""
            SELECT p.id AS payment_id,p.transaction_id,p.provider,p.currency,p.amount,o.user_id,o.order_number,
                   (SELECT COUNT(*) FROM checkout_order_item i WHERE i.order_id=o.id) AS item_count
            FROM order_support_request r JOIN checkout_order o ON o.id=r.order_id
            JOIN checkout_payment p ON p.order_id=o.id
            WHERE r.id=? AND o.status='completed' AND p.status='completed'
            ORDER BY p.created_at DESC,p.id LIMIT 1
            """,id);
    }

    private boolean eligible(Map<String,Object> payment) {
        if ("stripe".equals(payment.get("provider"))) return "USD".equals(payment.get("currency")) && payment.get("transaction_id")!=null;
        return "esewa".equals(payment.get("provider")) && "NPR".equals(payment.get("currency"))
            && ((Number)payment.get("item_count")).intValue()==1;
    }
}
