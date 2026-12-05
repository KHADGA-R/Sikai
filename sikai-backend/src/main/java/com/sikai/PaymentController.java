package com.sikai;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/checkout")
public class PaymentController {
    public record StartInput(@NotNull @Pattern(regexp="esewa|khalti|paypal|stripe") String provider,@NotNull @DecimalMin("0.01") BigDecimal expectedAmount,@NotNull @Pattern(regexp="NPR|USD") String expectedCurrency,String billingCountry) {}
    public record VerifyInput(@Size(max=16000) String data) {}
    private final PaymentService payments;
    private final PaymentGateway gateway;
    private final StripeGateway stripe;
    public PaymentController(PaymentService payments,PaymentGateway gateway,StripeGateway stripe) { this.payments=payments; this.gateway=gateway; this.stripe=stripe; }

    @PostMapping("/webhooks/stripe")
    public void stripeWebhook(@RequestBody byte[] body,@RequestHeader(name="Stripe-Signature",required=false) String signature) {
        var event=stripe.signedEvent(body,signature);
        if (java.util.Set.of("checkout.session.completed","checkout.session.expired").contains(event.path("type").asText())) {
            var session=event.path("data").path("object");
            payments.settleStripeEvent(session,stripe);
        }
    }

    @PostMapping("/orders/{orderId}/payments")
    public Object start(@PathVariable String orderId,@Valid @RequestBody StartInput input,@AuthenticationPrincipal AuthService.User user) {
        var reserved=payments.reserve(orderId,input.provider(),input.expectedAmount(),input.expectedCurrency(),input.billingCountry(),user);
        String id=reserved.payment().get("id").toString();
        if(reserved.fresh()) initialize(id,user);
        return payments.response(payments.owned(id,user));
    }

    @PostMapping("/payments/{id}/verify")
    public Object verify(@PathVariable String id,@Valid @RequestBody(required=false) VerifyInput input,@AuthenticationPrincipal AuthService.User user) {
        var payment=payments.owned(id,user);
        if(recoverable(payment)) {
            initialize(id,user); payment=payments.owned(id,user);
        }
        return payments.settle(id,payments.verify(payment,input==null?null:input.data()),user);
    }

    @GetMapping("/payments/{id}")
    public Map<String,Object> payment(@PathVariable String id,@AuthenticationPrincipal AuthService.User user) { return payments.response(payments.owned(id,user)); }

    /** Check settlement before reopening an existing provider session; never repost an eSewa UUID. */
    @PostMapping("/payments/{id}/resume")
    public Object resume(@PathVariable String id,@AuthenticationPrincipal AuthService.User user) {
        var payment=payments.owned(id,user);
        if(recoverable(payment)) { initialize(id,user); payment=payments.owned(id,user); }
        var result=payments.settle(id,payments.verify(payment,null),user);
        if("pending".equals(result.get("status"))) payments.checkSeatHold(result.get("orderId").toString(),user);
        if("pending".equals(result.get("status")) && "esewa".equals(result.get("provider"))) {
            var redirect=result.get("redirect");
            Db.require(redirect instanceof Map<?,?> && "GET".equals(((Map<?,?>)redirect).get("method")),org.springframework.http.HttpStatus.CONFLICT,"This older eSewa checkout cannot be reopened safely. Use the original eSewa tab or check status after it expires");
        }
        return result;
    }

    private void initialize(String id,AuthService.User user) {
        var payment=payments.owned(id,user);
        if (!"creating".equals(payment.get("status"))) return;
        try {
            var redirect=gateway.start(payment.get("provider").toString(),id,payment.get("order_id").toString(),payment.get("course_title").toString(),(BigDecimal)payment.get("amount"),((Number)payment.get("created_at")).longValue());
            payments.initialized(id,redirect,user);
        } catch (StripeGateway.ExpiredCreation error) {
            payments.expireUncreatedStripePayment(id,user);
        }
    }

    private boolean recoverable(Map<String,Object> payment) {
        return "creating".equals(payment.get("status")) && java.util.Set.of("paypal","stripe").contains(payment.get("provider"));
    }
}
