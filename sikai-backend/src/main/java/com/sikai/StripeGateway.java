package com.sikai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import static org.springframework.http.HttpStatus.*;

@Service
public class StripeGateway {
    static class ExpiredCreation extends ResponseStatusException {
        ExpiredCreation() { super(CONFLICT,"The Stripe checkout window expired. Refresh checkout to start a new payment."); }
    }
    private static class CreationNeedsRecovery extends ResponseStatusException {
        CreationNeedsRecovery() { super(CONFLICT,"Stripe checkout needs reconciliation"); }
    }
    private static final org.slf4j.Logger LOG = LoggerFactory.getLogger(StripeGateway.class);
    static final long SESSION_LIFETIME_MS = Duration.ofMinutes(35).toMillis();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper json;
    private final String key, webhookSecret, api, frontend;
    private final boolean enabled, liveMode;

    public StripeGateway(ObjectMapper json,
        @Value("${sikai.payments.stripe.enabled:false}") boolean enabled,
        @Value("${sikai.payments.stripe.live-mode:false}") boolean liveMode,
        @Value("${sikai.payments.stripe.secret-key:}") String key,
        @Value("${sikai.payments.stripe.webhook-secret:}") String webhookSecret,
        @Value("${sikai.payments.stripe.api-url:https://api.stripe.com}") String api,
        @Value("${sikai.payments.frontend-url:http://localhost:4200}") String frontend) {
        this.json=json; this.enabled=enabled; this.liveMode=liveMode; this.key=key; this.webhookSecret=webhookSecret;
        this.api=api.replaceAll("/+$",""); this.frontend=frontend.replaceAll("/+$","");
    }

    public boolean available() {
        String mode=liveMode?"live_":"test_";
        return enabled && (key.startsWith("sk_"+mode) || key.startsWith("rk_"+mode)) && webhookSecret.startsWith("whsec_");
    }

    public PaymentGateway.Start start(String id,String orderId,String title,BigDecimal amount,long createdAt) {
        String callback=frontend+"/checkout/orders/"+orderId+"/payment/"+id;
        var fields=Map.ofEntries(
            Map.entry("mode","payment"),Map.entry("allowed_payment_method_types[0]","card"),
            Map.entry("adaptive_pricing[enabled]","false"),Map.entry("client_reference_id",id),
            Map.entry("line_items[0][quantity]","1"),Map.entry("line_items[0][price_data][currency]","usd"),
            Map.entry("line_items[0][price_data][unit_amount]",amount.movePointRight(2).toBigIntegerExact().toString()),
            Map.entry("line_items[0][price_data][product_data][name]",title),
            Map.entry("expires_at",Long.toString((createdAt+SESSION_LIFETIME_MS)/1000)),
            Map.entry("success_url",callback),Map.entry("cancel_url",callback+"?cancelled=1"));
        String body=fields.entrySet().stream().sorted(Map.Entry.comparingByKey())
            .map(field -> encode(field.getKey())+"="+encode(field.getValue())).collect(java.util.stream.Collectors.joining("&"));
        JsonNode result;
        try {
            result=send(request("/v1/checkout/sessions").header("Stripe-Version","2026-11-18.endive").header("Idempotency-Key","sikai-checkout-"+id)
                .header("Content-Type","application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(body)).build());
        } catch (CreationNeedsRecovery error) {
            result=recoverSession(id,amount,createdAt);
            if (result.path("url").asText().isBlank()) return new PaymentGateway.Start(sessionId(result),Map.of());
        }
        String reference=sessionId(result);
        URI redirect=URI.create(result.path("url").asText());
        Db.require("https".equals(redirect.getScheme()) && "checkout.stripe.com".equals(redirect.getHost())
            && redirect.getUserInfo()==null && redirect.getPort()==-1,BAD_GATEWAY,"Invalid Stripe checkout destination");
        return new PaymentGateway.Start(reference,Map.of("method","GET","url",redirect.toString(),"fields",Map.of()));
    }

    private JsonNode recoverSession(String id,BigDecimal amount,long createdAt) {
        String path="/v1/checkout/sessions?limit=100&created%5Bgte%5D="+(createdAt/1000);
        String cursor="";
        for (int page=0;page<10;page++) {
            var result=send(request(path+cursor).GET().build());
            var sessions=result.path("data");
            Db.require(sessions.isArray() && result.path("has_more").isBoolean(),BAD_GATEWAY,"Invalid Stripe checkout list");
            for (var candidate:sessions) {
                if (id.equals(candidate.path("client_reference_id").asText())) {
                    verifySession(candidate,id,amount);
                    return candidate;
                }
            }
            if (!result.path("has_more").asBoolean()) throw new ExpiredCreation();
            Db.require(!sessions.isEmpty(),BAD_GATEWAY,"Invalid Stripe checkout page");
            cursor="&starting_after="+sessionId(sessions.get(sessions.size()-1));
        }
        throw new ResponseStatusException(CONFLICT,"Stripe checkout search is incomplete. Contact support before retrying.");
    }

    public PaymentGateway.Verification verify(String id,String reference,BigDecimal amount) {
        Db.require(reference.matches("cs_[A-Za-z0-9_]{1,150}"),CONFLICT,"Stripe checkout is not ready");
        var result=send(request("/v1/checkout/sessions/"+reference).GET().build());
        Db.require(reference.equals(sessionId(result)),BAD_GATEWAY,"Stripe checkout reference did not match");
        return verifySession(result,id,amount);
    }

    public PaymentGateway.Verification refundStatus(String intent,BigDecimal amount) {
        Db.require(available(),SERVICE_UNAVAILABLE,"Stripe is not configured");
        Db.require(intent!=null && intent.matches("pi_[A-Za-z0-9_]{1,150}"),CONFLICT,"Stripe payment reference is missing");
        var result=send(request("/v1/refunds?payment_intent="+intent+"&limit=100").GET().build());
        BigDecimal cents=amount.movePointRight(2);
        Db.require(result.path("data").isArray(),BAD_GATEWAY,"Invalid Stripe refund response");
        boolean partial=false;
        for(var refund:result.path("data")) {
            if (!intent.equals(refund.path("payment_intent").asText()) || !"usd".equals(refund.path("currency").asText())
                || !"succeeded".equals(refund.path("status").asText())) continue;
            if (refund.path("amount").isIntegralNumber() && new BigDecimal(refund.path("amount").bigIntegerValue()).compareTo(cents)==0
                && refund.path("id").asText().matches("re_[A-Za-z0-9_]{1,150}"))
                return new PaymentGateway.Verification("FULL_REFUND",refund.path("id").asText());
            partial=true;
        }
        return new PaymentGateway.Verification(partial?"PARTIAL_REFUND":"COMPLETE",null);
    }

    PaymentGateway.Verification verifySession(JsonNode session,String id,BigDecimal amount) {
        Db.require(id.equals(session.path("client_reference_id").asText()) && "payment".equals(session.path("mode").asText())
            && "usd".equals(session.path("currency").asText()) && session.path("amount_total").isIntegralNumber()
            && new BigDecimal(session.path("amount_total").bigIntegerValue()).compareTo(amount.movePointRight(2))==0
            && session.path("livemode").isBoolean() && session.path("livemode").asBoolean()==liveMode,
            BAD_GATEWAY,"Stripe payment details did not match the order");
        if ("complete".equals(session.path("status").asText()) && "paid".equals(session.path("payment_status").asText())) {
            String intent=session.path("payment_intent").asText();
            Db.require(intent.matches("pi_[A-Za-z0-9_]{1,150}"),BAD_GATEWAY,"Stripe payment reference was missing");
            return new PaymentGateway.Verification("completed",intent);
        }
        return new PaymentGateway.Verification("expired".equals(session.path("status").asText())?"failed":"pending",null);
    }

    String sessionId(JsonNode session) {
        String id=session.path("id").asText();
        Db.require(id.matches("cs_[A-Za-z0-9_]{1,150}"),BAD_GATEWAY,"Stripe checkout reference was missing");
        return id;
    }

    JsonNode signedEvent(byte[] payload,String header) {
        Db.require(available(),SERVICE_UNAVAILABLE,"Stripe is not configured");
        Db.require(header!=null && header.length()<8192 && payload.length<=1_000_000,BAD_REQUEST,"Invalid Stripe webhook");
        var parts=Arrays.stream(header.split(",")).map(String::trim).toList();
        String timestamp=parts.stream().filter(part->part.matches("t=[0-9]{1,12}")).findFirst().orElse("t=0").substring(2);
        Db.require(Math.abs(Instant.now().getEpochSecond()-Long.parseLong(timestamp))<=300,BAD_REQUEST,"Invalid Stripe webhook timestamp");
        try {
            Mac mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(webhookSecret.getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            mac.update((timestamp+".").getBytes(StandardCharsets.UTF_8));
            byte[] expected=mac.doFinal(payload);
            Db.require(parts.stream().filter(part->part.matches("v1=[a-fA-F0-9]{64}"))
                .anyMatch(part->MessageDigest.isEqual(expected,HexFormat.of().parseHex(part.substring(3)))),
                BAD_REQUEST,"Invalid Stripe webhook signature");
            return json.readTree(payload);
        } catch (GeneralSecurityException | java.io.IOException e) {
            throw new ResponseStatusException(BAD_REQUEST,"Invalid Stripe webhook");
        }
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create(api+path)).timeout(Duration.ofSeconds(20)).header("Authorization","Bearer "+key);
    }
    private JsonNode send(HttpRequest request) {
        try {
            var response=http.send(request,HttpResponse.BodyHandlers.ofString());
            if (response.statusCode()/100!=2) {
                JsonNode error = null;
                try { error = json.readTree(response.body()); }
                catch (com.fasterxml.jackson.core.JsonProcessingException ignored) { /* Stripe may return a non-JSON error. */ }
                var detail = error == null ? com.fasterxml.jackson.databind.node.MissingNode.getInstance() : error.path("error");
                LOG.warn("Stripe rejected a request (HTTP {}, request ID {}, code {}, parameter {}): {}",
                    response.statusCode(), diagnostic(response.headers().firstValue("Request-Id").orElse("")),
                    diagnostic(detail.path("code").asText()), diagnostic(detail.path("param").asText()),
                    diagnosticMessage(detail.path("message").asText()));
                if (response.statusCode()==400 && request.method().equals("POST")
                    && request.uri().getPath().equals("/v1/checkout/sessions") && "idempotency_error".equals(detail.path("type").asText())) {
                    throw new CreationNeedsRecovery();
                }
                if (response.statusCode()==400 && request.method().equals("POST")
                    && request.uri().getPath().equals("/v1/checkout/sessions")
                    && ("expires_at".equals(detail.path("param").asText())
                        || detail.path("message").asText().contains("`expires_at` timestamp must be at least 30 minutes"))) {
                    throw new CreationNeedsRecovery();
                }
                throw new ResponseStatusException(BAD_GATEWAY,"Stripe could not process the request. Check payment status before retrying");
            }
            return json.readTree(response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ResponseStatusException(BAD_GATEWAY,"Stripe request interrupted");
        } catch (java.io.IOException e) {
            throw new ResponseStatusException(BAD_GATEWAY,"Unable to contact Stripe");
        }
    }
    private static String diagnostic(String value) {
        String safe = value.replace("[", ".").replace("]", "");
        return safe.matches("[A-Za-z0-9_.-]{1,120}") ? safe : "-";
    }
    private String diagnosticMessage(String message) {
        if (message.isBlank()) return "No Stripe error message was returned";
        return message.replace(key,"[redacted]").replace(webhookSecret,"[redacted]")
            .replaceAll("(?i)\\b(?:(?:sk|rk|pk|cs)_(?:test|live)_|whsec_|pi_)[A-Za-z0-9_-]+","[redacted]")
            .replaceAll("(?i)https?://\\S+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}","[redacted]")
            .replaceAll("\\p{Cntrl}"," ").strip().codePoints().limit(350)
            .collect(StringBuilder::new,StringBuilder::appendCodePoint,StringBuilder::append).toString();
    }
    private static String encode(String value) { return URLEncoder.encode(value,StandardCharsets.UTF_8); }
}
