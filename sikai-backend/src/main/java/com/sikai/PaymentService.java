package com.sikai;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import java.math.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import static org.springframework.http.HttpStatus.*;

/** Persist immutable provider-currency attempts and serialize settlement by buyer. */
@Service
public class PaymentService {
    // Keep these markets in sync with the checkout billing-country selector.
    private static final Set<String> COUNTRY_CODES=Set.of(
        "AE", "AT", "AU", "BD", "BE", "BH", "CA", "CH", "CY", "CZ", "DE", "DK", "ES", "FI", "FR", "GB",
        "GR", "HK", "HR", "IE", "IL", "IN", "IT", "JO", "JP", "KR", "KW", "LK", "MT", "MV", "MY", "NL",
        "NO", "NP", "NZ", "OM", "PL", "PT", "QA", "RO", "SA", "SE", "SG", "SK", "TH", "TW", "US", "ZA"
    );
    public record Reservation(Map<String,Object> payment, boolean fresh) {}
    private final Db db;
    private final PaymentGateway gateway;
    private final ObjectMapper mapper;
    private final BigDecimal rate;
    private final CheckoutOrders orders;
    @Value("${PAYPAL_CHECKOUT_COUNTRIES:US,CA,GB,AU}")
    private String paypalCountries="US,CA,GB,AU";
    @Value("${STRIPE_CHECKOUT_COUNTRIES:}")
    private String stripeCountries="";

    public PaymentService(Db db,PaymentGateway gateway,ObjectMapper mapper,CheckoutOrders orders,@Value("${sikai.payments.usd-npr-rate:0}") BigDecimal rate) {
        this.db=db; this.gateway=gateway; this.mapper=mapper; this.orders=orders; this.rate=rate;
        if(rate.signum()<0) throw new IllegalArgumentException("USD_NPR_RATE must be positive or zero to disable paid checkout");
    }

    public Map<String,Object> quote(long courseId,AuthService.User user,BigDecimal usd) {
        return quote(courseId,user,usd,null);
    }
    public Map<String,Object> quote(long courseId,AuthService.User user,BigDecimal usd,String country) {
        var active=db.list("SELECT p.*,o.amount AS original_amount FROM checkout_payment p JOIN checkout_order o ON o.id=p.order_id WHERE o.user_id=? AND o.basket_key=? AND p.status IN ('creating','pending') ORDER BY p.created_at DESC",user.id(),"courses:"+courseId);
        return quoteData(courseId,user,usd,active,country);
    }
    public Map<String,Object> quoteOrder(String orderId,AuthService.User user) {
        return quoteOrder(orderId,user,null);
    }
    public Map<String,Object> quoteOrder(String orderId,AuthService.User user,String country) {
        var order=orders.owned(orderId,user);
        if (order.get("liveSession")!=null && "pending".equals(order.get("status"))) order=orders.liveQuote(orderId,user);
        var active=db.list("SELECT p.*,o.amount AS original_amount FROM checkout_payment p JOIN checkout_order o ON o.id=p.order_id WHERE o.user_id=? AND o.id=? AND p.status IN ('creating','pending') ORDER BY p.created_at DESC",user.id(),orderId);
        var result=quoteData((Long)order.get("courseId"),user,(BigDecimal)order.get("amount"),active,country);
        result.put("orderId",orderId); result.put("items",order.get("items")); result.put("status",order.get("status"));
        result.put("subtotal",order.get("subtotal")); result.put("discountAmount",order.get("discountAmount")); result.put("couponCode",order.get("couponCode"));
        result.put("liveSession",order.get("liveSession"));
        return result;
    }
    private Map<String,Object> quoteData(Long courseId,AuthService.User user,BigDecimal usd,List<Map<String,Object>> active,String requested) {
        String country=billingCountry(requested);
        if (!active.isEmpty() && active.get(0).get("billing_country") instanceof String saved) country=saved;
        boolean inNpr=rate.signum()>0 && (country==null || country.equals("NP"));
        BigDecimal amount=inNpr?convert(usd):usd;
        var result=new LinkedHashMap<String,Object>();
        result.put("courseId",courseId); result.put("amount",active.isEmpty()?amount:active.get(0).get("amount"));
        result.put("currency",active.isEmpty()?(inNpr?"NPR":"USD"):active.get(0).get("currency")); result.put("originalAmount",active.isEmpty()?usd:active.get(0).get("original_amount")); result.put("originalCurrency","USD");
        result.put("billingCountry",country);
        result.put("exchangeRate",rate); result.put("enrolled",courseId!=null && db.exists("SELECT user_id FROM enrollment WHERE user_id=? AND course_id=?",user.id(),courseId));
        final String market=country;
        var providers=List.of(option("stripe","Credit or debit card",usd,active),option("esewa","eSewa",usd,active),option("khalti","Khalti",usd,active),option("paypal","PayPal",usd,active))
            .stream().filter(p -> offers(market,p.get("id").toString()) ||
                (!active.isEmpty() && p.get("id").equals(active.get(0).get("provider")))).toList();
        result.put("providers",providers);
        result.put("paymentAvailable",providers.stream().anyMatch(p->Boolean.TRUE.equals(p.get("available"))));
        result.put("activeAttempt",active.isEmpty()?null:active.get(0).get("id"));
        result.put("activeProvider",active.isEmpty()?null:active.get(0).get("provider"));
        result.put("configurationMessage",country==null?"Online payments are unavailable until the store configures a payment provider."
            :"No online payment methods are available for your billing country.");
        return result;
    }
    private Map<String,Object> option(String key,String label,BigDecimal usd,List<Map<String,Object>> active) {
        BigDecimal amount=chargesUsd(key)?usd:convert(usd);
        String currency=chargesUsd(key)?"USD":"NPR";
        if(!active.isEmpty() && key.equals(active.get(0).get("provider"))) amount=(BigDecimal)active.get(0).get("amount");
        boolean available=gateway.available(key) && (chargesUsd(key) || rate.signum()>0)
            && (!key.equals("khalti") || amount.compareTo(new BigDecimal("10"))>=0)
            && (!key.equals("stripe") || stripeAmountAllowed(amount));
        return Map.of("id",key,"label",label,"amount",amount,"currency",currency,"available",available);
    }
    private BigDecimal convert(BigDecimal usd) { return usd.multiply(rate).setScale(2,RoundingMode.HALF_UP); }

    private String billingCountry(String code) {
        if (code==null) return null;
        String country=code.trim().toUpperCase(Locale.ROOT);
        Db.require(COUNTRY_CODES.contains(country),BAD_REQUEST,"Choose a valid billing country");
        return country;
    }

    private boolean offers(String country,String provider) {
        if (provider.equals("stripe")) {
            return gateway.available(provider) && (country==null || stripeCountries.isBlank() ||
                Arrays.stream(stripeCountries.split(",")).map(String::trim).anyMatch(country::equalsIgnoreCase));
        }
        if (country==null) return true;
        if (!provider.equals("paypal")) return country.equals("NP");
        return Arrays.stream(paypalCountries.split(",")).map(String::trim).anyMatch(country::equalsIgnoreCase);
    }
    private boolean chargesUsd(String provider) { return provider.equals("paypal") || provider.equals("stripe"); }
    private boolean stripeAmountAllowed(BigDecimal amount) {
        return amount.compareTo(new BigDecimal("0.50"))>=0 && amount.compareTo(new BigDecimal("999999.99"))<=0;
    }

    /** Commit the reservation before calling a provider, preventing duplicate starts after timeouts. */
    @Transactional
    public Reservation reserve(String orderId,String provider,BigDecimal expectedAmount,String expectedCurrency,String requestedCountry,AuthService.User user) {
        String country=billingCountry(requestedCountry);
        orders.lockScheduleFor(orderId,user);
        lock(user);
        var order=db.one("SELECT * FROM checkout_order WHERE id=? AND user_id=?",orderId,user.id());
        Db.require("pending".equals(order.get("status")),CONFLICT,"This order is already completed");
        orders.checkSeatHold(orderId,user);
        var existing=db.list("SELECT * FROM checkout_payment WHERE order_id=? AND status IN ('creating','pending','completed') ORDER BY created_at DESC",orderId);
        if(!existing.isEmpty()) {
            var payment=existing.get(0);
            Db.require(country==null || payment.get("billing_country")==null || country.equals(payment.get("billing_country")),
                CONFLICT,"Billing country is locked while payment is in progress");
            Db.require(expectedCurrency.equals(payment.get("currency")),CONFLICT,"Payment currency changed. Refresh checkout to review the total");
            Db.require(((BigDecimal)payment.get("amount")).compareTo(expectedAmount)==0,CONFLICT,"A payment with a different total is already in progress. Refresh checkout to review it");
            Db.require(provider.equals(payment.get("provider")),CONFLICT,"A payment is already in progress with "+payment.get("provider")+". Check its status before changing provider");
            if(chargesUsd(provider) && "creating".equals(payment.get("status"))) return new Reservation(payment,true);
            Db.require(!"creating".equals(payment.get("status")),CONFLICT,"Payment initiation is unresolved. Check payment status or contact support before trying another payment");
            return new Reservation(payment,false);
        }
        Db.require(offers(country,provider),BAD_REQUEST,"This payment method is unavailable for the selected billing country");
        Db.require((chargesUsd(provider) || rate.signum()>0) && gateway.available(provider),SERVICE_UNAVAILABLE,"This payment provider or its currency pricing is not configured");
        orders.validate(orderId,user);
        String currency=chargesUsd(provider)?"USD":"NPR";
        Db.require(currency.equals(expectedCurrency),CONFLICT,"Incorrect payment currency. Refresh checkout to review the total");
        BigDecimal amount=chargesUsd(provider)?(BigDecimal)order.get("amount"):convert((BigDecimal)order.get("amount"));
        Db.require(amount.signum()>0,BAD_REQUEST,"Use free checkout for this course");
        Db.require(amount.compareTo(expectedAmount)==0,CONFLICT,"Checkout total changed. Refresh and review the new total");
        Db.require(!provider.equals("khalti") || amount.compareTo(new BigDecimal("10"))>=0,BAD_REQUEST,"Khalti requires at least NPR 10");
        Db.require(!provider.equals("stripe") || stripeAmountAllowed(amount),BAD_REQUEST,"This total is outside the card payment limits");
        if(order.get("live_slot_id")==null) orders.reserveDiscount(orderId,user);
        String id=Db.id();
        long createdAt=System.currentTimeMillis();
        db.update("INSERT INTO checkout_payment(id,order_id,course_id,provider,amount,currency,status,created_at,billing_country) VALUES (?,?,?,?,?,?,'creating',?,?)",id,orderId,order.get("course_id"),provider,amount,currency,createdAt,country);
        if (provider.equals("stripe") && order.get("live_slot_id") instanceof String slotId) {
            db.update("UPDATE checkout_order SET seat_hold_until=LEAST(?,(SELECT start_at FROM live_slot WHERE id=?)) WHERE id=?",
                (createdAt+StripeGateway.SESSION_LIFETIME_MS)/1000*1000,slotId,orderId);
        }
        return new Reservation(db.one("SELECT * FROM checkout_payment WHERE id=?",id),true);
    }

    public Map<String,Object> owned(String id,AuthService.User user) {
        return db.one("SELECT p.*,o.user_id,o.course_id,o.course_title FROM checkout_payment p JOIN checkout_order o ON o.id=p.order_id WHERE p.id=? AND o.user_id=?",id,user.id());
    }

    @Transactional
    public void initialized(String id,PaymentGateway.Start start,AuthService.User user) {
        lock(user); owned(id,user);
        try { db.update("UPDATE checkout_payment SET reference=?,redirect_json=?,status='pending' WHERE id=? AND status='creating'",start.reference(),mapper.writeValueAsString(start.redirect()),id); }
        catch(com.fasterxml.jackson.core.JsonProcessingException e) { throw new IllegalStateException(e); }
    }

    public Map<String,Object> response(Map<String,Object> payment) {
        var result=new LinkedHashMap<String,Object>();
        for(String key:List.of("id","provider","amount","currency","status")) result.put(key,payment.get(key));
        result.put("courseId",payment.get("course_id"));
        result.put("orderId",payment.get("order_id"));
        result.put("courseIds",orders.items(payment.get("order_id").toString()).stream().map(i->i.get("courseId")).toList());
        if(payment.get("redirect_json")!=null) {
            try {
                var redirect=mapper.readValue(payment.get("redirect_json").toString(),new TypeReference<Map<String,Object>>(){});
                // Legacy forms have already consumed their UUID. Never send them for resubmission.
                if("esewa".equals(payment.get("provider")) && "POST".equals(redirect.get("method"))) result.put("legacySession",true);
                else result.put("redirect",redirect);
            }
            catch(Exception e) { throw new IllegalStateException("Invalid persisted payment redirect",e); }
        }
        return result;
    }

    /** Verify outside transactions; the final commit rechecks ownership/state under the same user lock. */
    public PaymentGateway.Verification verify(Map<String,Object> payment,String data) {
        if("completed".equals(payment.get("status"))) return new PaymentGateway.Verification("completed",payment.get("transaction_id").toString());
        if ("stripe".equals(payment.get("provider")) && "failed".equals(payment.get("status")) && payment.get("reference")==null) {
            return new PaymentGateway.Verification("failed",null);
        }
        Db.require(!"creating".equals(payment.get("status")) || "esewa".equals(payment.get("provider")),CONFLICT,"Payment initiation is unresolved. Contact support to reconcile this attempt");
        return gateway.verify(payment.get("provider").toString(),payment.get("id").toString(),Objects.toString(payment.get("reference"),""),(BigDecimal)payment.get("amount"),data);
    }

    @Transactional
    public void settleStripeEvent(JsonNode session, StripeGateway stripe) {
        String id=session.path("client_reference_id").asText();
        var rows=db.list("""
            SELECT p.reference,p.amount,u.id AS owner,u.name,u.email,u.role
            FROM checkout_payment p JOIN checkout_order o ON o.id=p.order_id JOIN app_user u ON u.id=o.user_id
            WHERE p.id=? AND p.provider='stripe'
            """,id);
        if (rows.isEmpty()) return;
        var payment=rows.get(0);
        String reference=stripe.sessionId(session);
        Db.require(payment.get("reference")==null || reference.equals(payment.get("reference")),BAD_GATEWAY,"Stripe checkout reference did not match");
        var verified=stripe.verifySession(session,id,(BigDecimal)payment.get("amount"));
        if ("pending".equals(verified.status())) return;
        settle(id,verified,new AuthService.User((String)payment.get("owner"),(String)payment.get("name"),(String)payment.get("email"),(String)payment.get("role")));
    }

    @Transactional
    public Map<String,Object> settle(String id,PaymentGateway.Verification verified,AuthService.User user) {
        orders.lockScheduleFor(owned(id,user).get("order_id").toString(),user);
        lock(user); var payment=owned(id,user);
        if("completed".equals(payment.get("status"))) return response(payment);
        if("failed".equals(payment.get("status")) && !"completed".equals(verified.status())) return response(payment);
        if("completed".equals(verified.status())) {
            orders.fulfill(payment.get("order_id").toString(),user);
            db.update("UPDATE checkout_payment SET status='completed',transaction_id=? WHERE id=?",verified.transactionId(),id);
        } else {
            db.update("UPDATE checkout_payment SET status=? WHERE id=?",verified.status(),id);
            if("failed".equals(verified.status())) {
                db.update("UPDATE checkout_order SET seat_hold_until=0 WHERE id=? AND live_slot_id IS NOT NULL",payment.get("order_id"));
                orders.releaseDiscount(payment.get("order_id").toString());
            }
        }
        return response(owned(id,user));
    }
    public void checkSeatHold(String orderId,AuthService.User user) { orders.checkSeatHold(orderId,user); }
    @Transactional
    public void expireUncreatedStripePayment(String id,AuthService.User user) {
        orders.lockScheduleFor(owned(id,user).get("order_id").toString(),user);
        lock(user);
        var payment=owned(id,user);
        if ("stripe".equals(payment.get("provider")) && "creating".equals(payment.get("status")) && payment.get("reference")==null) {
            settle(id,new PaymentGateway.Verification("failed",null),user);
        }
    }
    private void lock(AuthService.User user) { db.one("SELECT id FROM app_user WHERE id=? FOR UPDATE",user.id()); }
}
