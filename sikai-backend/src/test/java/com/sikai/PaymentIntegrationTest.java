package com.sikai;

import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.atomic.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.*;

/** Exercise actual HTTP provider adapters against a local fake provider, with real SQL and auth. */
@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:sikai-payments;MODE=PostgreSQL;DB_CLOSE_DELAY=-1","sikai.payments.usd-npr-rate=100","sikai.payments.esewa.product-code=TEST","sikai.payments.esewa.secret-key=test-secret","sikai.payments.khalti.secret-key=test-key","sikai.admin-email=orders-admin@test.example","sikai.admin-password=LocalOrderTest123!","logging.level.root=WARN","debug=false"})
@AutoConfigureMockMvc
class PaymentIntegrationTest {
    static final ObjectMapper JSON=new ObjectMapper();
    static final AtomicReference<String> state=new AtomicReference<>("Completed");
    static final AtomicReference<BigDecimal> paid=new AtomicReference<>(new BigDecimal("100000"));
    static final AtomicInteger starts=new AtomicInteger();
    static final AtomicReference<JsonNode> initiate=new AtomicReference<>();
    static final AtomicBoolean rejectStart=new AtomicBoolean(false);
    static final AtomicInteger esewaStarts=new AtomicInteger();
    static final Set<String> esewaIds=java.util.concurrent.ConcurrentHashMap.newKeySet();
    static final AtomicReference<String> paypalState=new AtomicReference<>("CREATED");
    static final AtomicReference<String> paypalCurrency=new AtomicReference<>("USD");
    static final AtomicReference<String> paypalAmount=new AtomicReference<>("10.00");
    static final AtomicReference<String> captureState=new AtomicReference<>("COMPLETED");
    static final AtomicReference<JsonNode> paypalCreate=new AtomicReference<>();
    static final AtomicInteger captures=new AtomicInteger();
    static final Map<String,JsonNode> paypalOrders=new java.util.concurrent.ConcurrentHashMap<>();
    static final Map<String,Map<String,String>> stripeSessions=new java.util.concurrent.ConcurrentHashMap<>();
    static final AtomicBoolean stripeRefunded=new AtomicBoolean();
    static final AtomicBoolean rejectStripeExpiry=new AtomicBoolean();
    static final AtomicBoolean rejectStripeIdempotency=new AtomicBoolean();
    static HttpServer server;
    static {
        try {
            server=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            server.createContext("/",exchange->{
                Object response;
                String path=exchange.getRequestURI().getPath();
                if(path.equals("/v1/checkout/sessions") && exchange.getRequestMethod().equals("GET")) {
                    response=Map.of("data",stripeSessions.keySet().stream().map(ref -> stripeSession(ref,"open","unpaid")).toList(),"has_more",false);
                } else if(path.equals("/v1/checkout/sessions")) {
                    if (rejectStripeIdempotency.getAndSet(false)) {
                        byte[] error="{\"error\":{\"type\":\"idempotency_error\"}}".getBytes(StandardCharsets.UTF_8);
                        exchange.sendResponseHeaders(400,error.length);
                        exchange.getResponseBody().write(error);
                        exchange.close();
                        return;
                    }
                    if (rejectStripeExpiry.getAndSet(false)) {
                        byte[] error="{\"error\":{\"message\":\"The `expires_at` timestamp must be at least 30 minutes from Checkout Session creation.\"}}".getBytes(StandardCharsets.UTF_8);
                        exchange.sendResponseHeaders(400,error.length);
                        exchange.getResponseBody().write(error);
                        exchange.close();
                        return;
                    }
                    var form=new HashMap<String,String>();
                    for(String entry:new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8).split("&")) {
                        var pair=entry.split("=",2);
                        form.put(java.net.URLDecoder.decode(pair[0],StandardCharsets.UTF_8),java.net.URLDecoder.decode(pair[1],StandardCharsets.UTF_8));
                    }
                    String id=form.get("client_reference_id");
                    assertThat(exchange.getRequestHeaders().getFirst("Idempotency-Key")).isEqualTo("sikai-checkout-"+id);
                    String ref=stripeReference(id);
                    stripeSessions.put(ref,form);
                    response=Map.of("id",ref,"url","https://checkout.stripe.com/c/pay/"+ref);
                } else if(path.startsWith("/v1/checkout/sessions/")) {
                    response=stripeSession(path.substring(path.lastIndexOf('/')+1),"open","unpaid");
                } else if(path.equals("/v1/refunds")) {
                    String intent=exchange.getRequestURI().getQuery().split("=")[1].split("&")[0];
                    response=Map.of("data",stripeRefunded.get()?List.of(Map.of("id","re_test","payment_intent",intent,"status","succeeded","currency","usd","amount",1000)):List.of());
                } else if(path.equals("/form/")) {
                    esewaStarts.incrementAndGet();
                    var form=new HashMap<String,String>();
                    for(String entry:new String(exchange.getRequestBody().readAllBytes(),StandardCharsets.UTF_8).split("&")) {
                        var pair=entry.split("=",2); form.put(java.net.URLDecoder.decode(pair[0],StandardCharsets.UTF_8),java.net.URLDecoder.decode(pair[1],StandardCharsets.UTF_8));
                    }
                    String id=form.get("transaction_uuid");
                    if(esewaIds.add(id)) {
                        exchange.getResponseHeaders().add("Location","https://rc-epay.esewa.com.np/epay?bookingId="+id); exchange.sendResponseHeaders(302,-1); exchange.close(); return;
                    }
                    response=Map.of("error_message","Duplicate transaction UUID.","code",0);
                } else if(path.equals("/v1/oauth2/token")) {
                    response=Map.of("access_token","paypal-test-access","expires_in",3600);
                } else if(path.startsWith("/v2/checkout/orders")) {
                    String reference;
                    if(path.equals("/v2/checkout/orders")) {
                        var input=JSON.readTree(exchange.getRequestBody()); paypalCreate.set(input);
                        reference="PP-"+input.get("purchase_units").get(0).get("custom_id").asText();
                        paypalOrders.putIfAbsent(reference,input);
                        response=Map.of("id",reference,"links",List.of(Map.of("rel","payer-action","href","https://www.sandbox.paypal.com/checkoutnow?token="+reference)));
                    } else {
                        reference=path.split("/")[4];
                        if(path.endsWith("/capture")) {
                            captures.incrementAndGet(); paypalState.set("COMPLETED");
                            assertThat(exchange.getRequestHeaders().getFirst("PayPal-Request-Id")).endsWith("-capture");
                            response=Map.of("id",reference,"status","COMPLETED");
                        } else {
                            var unit=paypalOrders.get(reference).get("purchase_units").get(0);
                            var amount=Map.of("currency_code",paypalCurrency.get(),"value",paypalAmount.get());
                            response=Map.of("id",reference,"intent","CAPTURE","status",paypalState.get(),"purchase_units",List.of(Map.of("custom_id",unit.get("custom_id").asText(),"amount",amount,
                                "payments",Map.of("captures",List.of(Map.of("id","CAP-"+reference,"status",captureState.get(),"amount",amount))))));
                        }
                    }
                } else if(path.endsWith("initiate/")) {
                    starts.incrementAndGet();
                    if(rejectStart.get()) { exchange.sendResponseHeaders(503,-1); exchange.close(); return; }
                    initiate.set(JSON.readTree(exchange.getRequestBody()));
                    response=Map.of("pidx","pidx-"+initiate.get().get("purchase_order_id").asText(),"payment_url","https://test-pay.khalti.com/?pidx=test");
                } else if(path.endsWith("lookup/")) {
                    var input=JSON.readTree(exchange.getRequestBody());
                    response=Map.of("pidx",input.get("pidx").asText(),"status",state.get(),"total_amount",paid.get(),"transaction_id","txn-"+input.get("pidx").asText(),"refunded",false);
                } else {
                    var query=new HashMap<String,String>();
                    for(String entry:exchange.getRequestURI().getQuery().split("&")) { var parts=entry.split("=",2); query.put(parts[0],parts[1]); }
                    response=Map.of("product_code","TEST","transaction_uuid",query.get("transaction_uuid"),"total_amount",paid.get(),"status",state.get(),"ref_id","ref-"+query.get("transaction_uuid"));
                }
                byte[] bytes=JSON.writeValueAsBytes(response);
                exchange.getResponseHeaders().add("Content-Type","application/json");
                exchange.sendResponseHeaders(200,bytes.length); exchange.getResponseBody().write(bytes); exchange.close();
            });
            server.start();
        } catch(Exception e) { throw new ExceptionInInitializerError(e); }
    }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry registry) {
        String base="http://127.0.0.1:"+server.getAddress().getPort()+"/";
        registry.add("sikai.payments.khalti.api-url",()->base);
        registry.add("sikai.payments.esewa.status-url",()->base+"status/");
        registry.add("sikai.payments.esewa.form-url",()->base+"form/");
        registry.add("sikai.payments.paypal.api-url",()->base);
        registry.add("sikai.payments.paypal.client-id",()->"paypal-test-client");
        registry.add("sikai.payments.paypal.enabled",()->"true");
        registry.add("sikai.payments.paypal.client-secret",()->"paypal-test-secret");
        registry.add("sikai.payments.stripe.api-url",()->base);
        registry.add("sikai.payments.stripe.enabled",()->"true");
        registry.add("sikai.payments.stripe.secret-key",()->"sk_test_fixture");
        registry.add("sikai.payments.stripe.webhook-secret",()->"whsec_fixture");
        registry.add("STRIPE_CHECKOUT_COUNTRIES",()->"US,DE");
    }
    @AfterAll static void stop() { server.stop(0); }
    @BeforeEach void reset() { state.set("Completed"); paid.set(new BigDecimal("100000")); starts.set(0); rejectStart.set(false); esewaStarts.set(0); paypalState.set("CREATED"); paypalCurrency.set("USD"); paypalAmount.set("10.00"); captureState.set("COMPLETED"); captures.set(0); }
    @Autowired MockMvc mvc;
    @Autowired PaymentGateway gateway;
    @Autowired Db db;
    @Autowired CheckoutOrders checkoutOrders;
    @Autowired CouponService coupons;

    @Test void discountedPaymentsReserveUsageAndHonorTheAgreedTotal() throws Exception {
        String code="PAY_"+UUID.randomUUID().toString().substring(0,8);
        coupons.create(new CouponService.Input(code,"percent",new BigDecimal("25"),BigDecimal.ZERO,null,null,true,1,1));
        String buyer=register("student"),other=register("student"); long course=course();
        String order=order(buyer,course),second=order(other,course);
        call("PUT","/api/checkout/orders/"+order+"/coupon",buyer,Map.of("code",code),200);
        call("PUT","/api/checkout/orders/"+second+"/coupon",other,Map.of("code",code),200);
        var body=Map.of("provider","khalti","expectedAmount",750,"expectedCurrency","NPR");
        var payment=call("POST","/api/checkout/orders/"+order+"/payments",buyer,body,200);
        assertThat(initiate.get().get("amount").asLong()).isEqualTo(75000);
        call("DELETE","/api/checkout/orders/"+order+"/coupon",buyer,null,409);
        call("POST","/api/checkout/orders/"+second+"/payments",other,body,400);
        state.set("User canceled");
        verify(buyer,payment.get("id").asText(),Map.of(),200);
        assertThat(db.exists("SELECT order_id FROM coupon_redemption WHERE order_id=?",order)).isFalse();
        var next=call("POST","/api/checkout/orders/"+second+"/payments",other,body,200);
        db.update("UPDATE discount_coupon SET active=FALSE WHERE code=?",code);
        state.set("Completed"); paid.set(new BigDecimal("75000"));
        assertThat(verify(other,next.get("id").asText(),Map.of(),200).get("status").asText()).isEqualTo("completed");
        assertThat(call("GET","/api/me/enrollments",other,null,200)).hasSize(1);
        assertThat(db.one("SELECT status FROM coupon_redemption WHERE order_id=?",second).get("status")).isEqualTo("completed");
    }

    JsonNode call(String method,String path,String token,Object body,int status) throws Exception {
        var request=switch(method) { case "POST" -> post(path); case "PUT" -> put(path); case "DELETE" -> delete(path); default -> get(path); };
        if(token!=null) request.header("Authorization","Bearer "+token);
        if(body!=null) request.contentType(MediaType.APPLICATION_JSON).content(JSON.writeValueAsBytes(body));
        return JSON.readTree(mvc.perform(request).andExpect(status().is(status)).andReturn().getResponse().getContentAsString());
    }
    String register(String role) throws Exception { return call("POST","/api/auth/register",null,Map.of("name","Payment tester","email",UUID.randomUUID()+"@test.example","password","Pass12345!","role",role),201).get("token").asText(); }
    long course() throws Exception {
        String teacher=register("instructor");
        var data=new HashMap<String,Object>();
        data.put("title","Paid Nepali course"); data.put("description","Learn Nepali"); data.put("category","Languages"); data.put("subcategory","Nepali");
        data.put("price",10); data.put("level","BEGINNER"); data.put("durationHours",2); data.put("emoji","N"); data.put("accent","teal"); data.put("published",true);
        return call("POST","/api/instructor/courses",teacher,data,201).get("id").asLong();
    }
    String order(String buyer,long course) throws Exception { return call("POST","/api/checkout/orders",buyer,Map.of("courseId",course),200).get("id").asText(); }
    JsonNode start(String buyer,String order,String provider,int status) throws Exception { return call("POST","/api/checkout/orders/"+order+"/payments",buyer,Map.of("provider",provider,"expectedAmount",1000,"expectedCurrency","NPR"),status); }
    JsonNode verify(String buyer,String id,Object body,int status) throws Exception { return call("POST","/api/checkout/payments/"+id+"/verify",buyer,body,status); }

    private static String stripeReference(String id) { return "cs_test_"+id.replace("-",""); }

    private static Map<String,Object> stripeSession(String reference,String status,String paymentStatus) {
        var form=stripeSessions.get(reference);
        var session=new HashMap<String,Object>(Map.of("id",reference,"client_reference_id",form.get("client_reference_id"),"mode","payment",
            "currency","usd","amount_total",Long.parseLong(form.get("line_items[0][price_data][unit_amount]")),
            "livemode",false,"status",status,"payment_status",paymentStatus,"payment_intent","pi_"+reference));
        if ("open".equals(status)) session.put("url","https://checkout.stripe.com/c/pay/"+reference);
        return session;
    }

    private void stripeEvent(String type,Map<String,Object> session,boolean valid,int status) throws Exception {
        byte[] body=JSON.writeValueAsBytes(Map.of("type",type,"data",Map.of("object",session)));
        long time=java.time.Instant.now().getEpochSecond();
        var mac=javax.crypto.Mac.getInstance("HmacSHA256");
        mac.init(new javax.crypto.spec.SecretKeySpec("whsec_fixture".getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
        mac.update((time+".").getBytes(StandardCharsets.UTF_8));
        String signature=valid?HexFormat.of().formatHex(mac.doFinal(body)):"0".repeat(64);
        mvc.perform(post("/api/checkout/webhooks/stripe").contentType(MediaType.APPLICATION_JSON)
            .header("Stripe-Signature","t="+time+",v1="+signature).content(body)).andExpect(status().is(status));
    }

    @Test void stripeVerifiesSignedEventsBeforeEnrollmentAndReconcilesOriginalCardRefund() throws Exception {
        stripeRefunded.set(false);
        String buyer=register("student"),orderId=order(buyer,course());
        String path="/api/checkout/orders/"+orderId;
        var pay=Map.of("provider","stripe","expectedAmount",10,"expectedCurrency","USD","billingCountry","DE");
        var payment=call("POST",path+"/payments",buyer,pay,200);
        String id=payment.path("id").asText(),ref=stripeReference(id);
        assertThat(payment.at("/redirect/url").asText()).startsWith("https://checkout.stripe.com/");
        assertThat(call("POST",path+"/payments",buyer,pay,200).path("id").asText()).isEqualTo(id);
        assertThat(stripeSessions.get(ref)).containsEntry("allowed_payment_method_types[0]","card")
            .doesNotContainKey("payment_method_types[0]")
            .containsEntry("adaptive_pricing[enabled]","false");
        db.update("UPDATE checkout_payment SET status='creating',reference=NULL,redirect_json=NULL WHERE id=?",id);
        rejectStripeIdempotency.set(true);
        assertThat(call("POST","/api/checkout/payments/"+id+"/resume",buyer,null,200).at("/redirect/url").asText()).endsWith(ref);
        assertThat(verify(buyer,id,Map.of("data","untrusted"),200).path("status").asText()).isEqualTo("pending");
        var paidSession=stripeSession(ref,"complete","paid");
        stripeEvent("checkout.session.completed",paidSession,false,400);
        paidSession.put("amount_total",1);
        stripeEvent("checkout.session.completed",paidSession,true,502);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        paidSession.put("amount_total",1000);
        stripeEvent("checkout.session.completed",paidSession,true,200);
        stripeEvent("checkout.session.completed",paidSession,true,200);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(1);
        assertThat(call("GET",path+"/receipt",buyer,null,200).at("/payment/provider").asText()).isEqualTo("stripe");
        String admin=call("POST","/api/auth/login",null,Map.of("email","orders-admin@test.example","password","LocalOrderTest123!"),200).path("token").asText();
        String requestId=call("POST",path+"/support-requests",buyer,Map.of("kind","refund","message","Please review this purchase."),200).path("id").asText();
        String refund="/api/admin/orders/refunds/"+requestId;
        assertThat(call("POST",refund+"/review",admin,Map.of("approved",true),200).path("status").asText()).isEqualTo("processing");
        stripeRefunded.set(true);
        assertThat(call("POST",refund+"/reconcile",admin,null,200).path("status").asText()).isEqualTo("refunded");
    }

    @Test void stripeExpiryReleasesASeatAndAReplacementCheckoutBooksExactlyOnce() throws Exception {
        String teacher=register("instructor"),buyer=register("student"),slot=paidSlot(teacher);
        String checkout="/api/checkout/live-sessions/"+slot+"/order";
        var details=Map.of("goals","","timezone","UTC");
        String orderId=call("POST",checkout,buyer,details,200).path("id").asText();
        var pay=Map.of("provider","stripe","expectedAmount",10,"expectedCurrency","USD","billingCountry","US");
        String path="/api/checkout/orders/"+orderId+"/payments";
        String first=call("POST",path,buyer,pay,200).path("id").asText();
        stripeEvent("checkout.session.expired",stripeSession(stripeReference(first),"expired","unpaid"),true,200);
        assertThat(call("GET","/api/live-classes/slots",null,null,200).findValuesAsText("id")).contains(slot);
        call("POST",checkout,buyer,details,200);
        rejectStripeExpiry.set(true);
        var rejected=call("POST",path,buyer,pay,200);
        assertThat(rejected.path("status").asText()).isEqualTo("failed");
        assertThat(verify(buyer,rejected.path("id").asText(),Map.of(),200).path("status").asText()).isEqualTo("failed");
        call("POST",checkout,buyer,details,200);
        rejectStripeIdempotency.set(true);
        assertThat(call("POST",path,buyer,pay,200).path("status").asText()).isEqualTo("failed");
        call("POST",checkout,buyer,details,200);
        String second=call("POST",path,buyer,pay,200).path("id").asText();
        assertThat(second).isNotEqualTo(first);
        stripeEvent("checkout.session.completed",stripeSession(stripeReference(second),"complete","paid"),true,200);
        assertThat(call("GET","/api/live-classes/bookings",buyer,null,200)).hasSize(1);
    }

    @Test void countryControlsPaymentMethodsAndReceiptShowsTheVerifiedCharge() throws Exception {
        String buyer = register("student"), other = register("student");
        String path = "/api/checkout/orders/" + order(buyer, course());
        var nepal = call("GET", path + "/quote?billingCountry=NP", buyer, null, 200);
        assertThat(nepal.path("providers").findValuesAsText("id")).containsExactlyInAnyOrder("esewa", "khalti");
        var us = call("GET", path + "/quote?billingCountry=US", buyer, null, 200);
        assertThat(us.path("providers").findValuesAsText("id")).containsExactly("stripe","paypal");
        var unavailable = call("GET", path + "/quote?billingCountry=IN", buyer, null, 200);
        assertThat(unavailable.path("providers")).isEmpty();
        for (String country : List.of("BR", "CU", "IR", "KP")) {
            call("GET", path + "/quote?billingCountry=" + country, buyer, null, 400);
        }
        call("POST", path + "/payments", buyer,
            Map.of("provider", "paypal", "expectedAmount", 10, "expectedCurrency", "USD", "billingCountry", "IR"), 400);

        call("POST", path + "/payments", buyer,
            Map.of("provider", "khalti", "expectedAmount", 1000, "expectedCurrency", "NPR", "billingCountry", "US"), 400);
        var payment = call("POST", path + "/payments", buyer,
            Map.of("provider", "khalti", "expectedAmount", 1000, "expectedCurrency", "NPR", "billingCountry", "NP"), 200);
        var locked = call("GET", path + "/quote?billingCountry=US", buyer, null, 200);
        assertThat(locked.path("billingCountry").asText()).isEqualTo("NP");
        call("GET", path + "/receipt", buyer, null, 409);
        call("GET", path + "/receipt", other, null, 404);
        call("GET", path + "/details", other, null, 404);
        var pending=call("GET","/api/checkout/orders?status=in-progress",buyer,null,200);
        assertThat(pending.path("total").asInt()).isEqualTo(1);
        assertThat(pending.at("/attention/0/payment/id")).isEqualTo(payment.path("id"));
        assertThat(call("GET","/api/checkout/orders?paidOnly=true",buyer,null,200).path("orders")).isEmpty();

        verify(buyer, payment.path("id").asText(), Map.of(), 200);
        var receipt = call("GET", path + "/receipt", buyer, null, 200);
        assertThat(receipt.path("payment").path("amount").decimalValue()).isEqualByComparingTo("1000");
        assertThat(receipt.path("payment").path("currency").asText()).isEqualTo("NPR");
        assertThat(receipt.path("payment").path("paymentReference").asText()).isNotBlank();
        assertThat(receipt.path("items").get(0).path("enrolled").asBoolean()).isTrue();
        String number=receipt.path("orderNumber").asText();
        assertThat(number).matches("SK-[0-9]{4}-[0-9]{4}");
        var searched=call("GET","/api/checkout/orders?status=paid&search="+number,buyer,null,200);
        assertThat(searched.path("total").asInt()).isEqualTo(1);
        assertThat(searched.at("/orders/0/orderNumber").asText()).isEqualTo(number);
        assertThat(call("GET",path+"/details",buyer,null,200).at("/paymentAttempts/0/id")).isEqualTo(payment.path("id"));
        assertThat(call("GET","/api/checkout/orders?paidOnly=true",buyer,null,200).at("/orders/0/orderNumber").asText()).isEqualTo(number);
        assertThat(call("GET",path,buyer,null,200).path("orderNumber").asText()).isEqualTo(number);
        var support=Map.of("kind","refund","message","I need help with this purchase.");
        call("POST",path+"/support-requests",other,support,404);
        var sent=call("POST",path+"/support-requests",buyer,support,200);
        assertThat(call("POST",path+"/support-requests",buyer,support,200)).isEqualTo(sent);
        String lookup="/api/admin/orders?number="+number.toLowerCase(Locale.ROOT);
        call("GET",lookup,buyer,null,403);
        String admin=call("POST","/api/auth/login",null,
            Map.of("email","orders-admin@test.example","password","LocalOrderTest123!"),200).path("token").asText();
        var result=call("GET",lookup,admin,null,200);
        assertThat(result.path("orderNumber").asText()).isEqualTo(number);
        assertThat(result.path("supportRequests").path(0).path("message").asText()).isEqualTo(support.get("message"));
        assertThat(call("GET","/api/admin/orders",admin,null,200).path("requests").path(0).path("orderNumber").asText()).isEqualTo(number);
        String refund="/api/admin/orders/refunds/"+sent.path("id").asText();
        assertThat(call("POST",refund+"/review",admin,Map.of("approved",true),200).path("status").asText()).isEqualTo("needs_attention");
        call("POST",refund+"/reconcile",admin,null,409);
    }

    @Test void approvedEsewaRefundRequiresMatchingProviderConfirmationAndNotifiesOnce() throws Exception {
        String buyer=register("student");
        String admin=call("POST","/api/auth/login",null,
            Map.of("email","orders-admin@test.example","password","LocalOrderTest123!"),200).path("token").asText();
        String order=order(buyer,course());
        var payment=start(buyer,order,"esewa",200);
        String paymentId=payment.path("id").asText();
        paid.set(new BigDecimal("1000"));
        state.set("COMPLETE");
        assertThat(verify(buyer,paymentId,Map.of(),200).path("status").asText()).isEqualTo("completed");
        String orderPath="/api/checkout/orders/"+order;
        String requestId=call("POST",orderPath+"/support-requests",buyer,
            Map.of("kind","refund","message","Please review this purchase."),200).path("id").asText();
        String refund="/api/admin/orders/refunds/"+requestId;
        call("POST",refund+"/review",buyer,Map.of("approved",true),403);
        call("POST",refund+"/reconcile",admin,null,409);
        assertThat(call("POST",refund+"/review",admin,Map.of("approved",true),200).path("status").asText()).isEqualTo("processing");
        call("POST",refund+"/review",admin,Map.of("approved",false),409);
        assertThat(call("POST",refund+"/reconcile",admin,null,200).path("status").asText()).isEqualTo("processing");
        state.set("PARTIAL_REFUND");
        assertThat(call("POST",refund+"/reconcile",admin,null,200).path("status").asText()).isEqualTo("needs_attention");
        state.set("FULL_REFUND");
        paid.set(new BigDecimal("999"));
        call("POST",refund+"/reconcile",admin,null,502);
        assertThat(call("GET",orderPath+"/receipt",buyer,null,200).at("/supportRequests/0/status").asText()).isEqualTo("needs_attention");
        paid.set(new BigDecimal("1000"));
        for (int retry=0; retry<2; retry++) {
            assertThat(call("POST",refund+"/reconcile",admin,null,200).path("status").asText()).isEqualTo("refunded");
        }
        var receipt=call("GET",orderPath+"/receipt",buyer,null,200);
        assertThat(receipt.at("/supportRequests/0/refundReference").asText()).isEqualTo("ref-"+paymentId);
        assertThat(receipt.at("/payment/status").asText()).isEqualTo("completed");
        assertThat(call("GET","/api/me/notifications",buyer,null,200).path("items").findValuesAsText("type"))
            .filteredOn("refund_confirmed"::equals).hasSize(1);
    }

    @Test void paidLiveSeatIsHeldAndBookedOnlyAfterVerifiedPayment() throws Exception {
        String teacher=register("instructor"),buyer=register("student"),other=register("student");
        String slot=paidSlot(teacher);
        String checkout="/api/checkout/live-sessions/"+slot+"/order";
        var details=Map.of("goals","Work on fractions","timezone","UTC");
        call("POST","/api/live-classes/bookings",buyer,Map.of("slotId",slot,"goals","","timezone","UTC"),409);
        var order=call("POST",checkout,buyer,details,200);
        String orderId=order.path("id").asText();
        assertThat(call("POST",checkout,buyer,details,200).path("id").asText()).isEqualTo(orderId);
        assertThat(order.at("/liveSession/bookingStatus").asText()).isEqualTo("pending");
        assertThat(order.at("/liveSession/holdUntil").asLong()).isGreaterThan(System.currentTimeMillis());
        assertThat(call("GET","/api/live-classes/slots",null,null,200).findValuesAsText("id")).doesNotContain(slot);
        assertThat(call("GET","/api/live-classes/discovery?subject=Music",null,null,200).findValuesAsText("slotId")).doesNotContain(slot);
        call("POST",checkout,other,details,409);
        assertThat(call("GET","/api/live-classes/bookings",buyer,null,200)).isEmpty();
        var payment=start(buyer,orderId,"khalti",200);
        String paymentId=payment.path("id").asText();
        state.set("Pending");
        verify(buyer,paymentId,Map.of(),200);
        assertThat(call("GET","/api/live-classes/bookings",buyer,null,200)).isEmpty();
        state.set("Completed");
        verify(buyer,paymentId,Map.of(),200);
        verify(buyer,paymentId,Map.of(),200);
        var bookings=call("GET","/api/live-classes/bookings",buyer,null,200);
        assertThat(bookings).hasSize(1);
        assertThat(bookings.at("/0/slotId").asText()).isEqualTo(slot);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        var receipt=call("GET","/api/checkout/orders/"+orderId+"/receipt",buyer,null,200);
        assertThat(receipt.at("/liveSession/bookingStatus").asText()).isEqualTo("confirmed");
        assertThat(receipt.at("/payment/currency").asText()).isEqualTo("NPR");
    }

    @Test void liveOfferRepricesBeforePaymentAndKeepsTheAgreedPriceAfterPaymentStarts() throws Exception {
        String teacher=register("instructor"),buyer=register("student"),other=register("instructor");
        String slot=paidSlot(teacher);
        String offer="/api/live-classes/slots/"+slot+"/offer";
        long now=System.currentTimeMillis();
        var active=Map.of("price",5,"startsAt",now-60_000,"endsAt",now+60_000);
        call("PUT",offer,other,active,403);
        call("PUT",offer,teacher,Map.of("price",10,"startsAt",now-60_000,"endsAt",now+60_000),400);
        call("PUT",offer,teacher,active,200);
        assertThat(call("GET","/api/live-classes/discovery?subject=Music",null,null,200)
            .findValues("offerPrice")).anyMatch(price -> price.asInt()==5);
        var order=call("POST","/api/checkout/live-sessions/"+slot+"/order",buyer,Map.of("goals","","timezone","UTC"),200);
        String path="/api/checkout/orders/"+order.path("id").asText();
        assertThat(order.path("amount").decimalValue()).isEqualByComparingTo("5");
        assertThat(order.path("discountAmount").decimalValue()).isEqualByComparingTo("5");
        db.update("UPDATE live_slot SET offer_ends_at=? WHERE id=?",now-1,slot);
        var pay=Map.of("provider","khalti","expectedAmount",500,"expectedCurrency","NPR");
        call("POST",path+"/payments",buyer,pay,409);
        var revised=call("GET",path+"/quote",buyer,null,200);
        assertThat(revised.path("amount").decimalValue()).isEqualByComparingTo("1000");
        assertThat(revised.path("discountAmount").decimalValue()).isEqualByComparingTo("0");
        call("PUT",offer,teacher,active,200);
        assertThat(call("GET",path+"/quote",buyer,null,200).path("amount").decimalValue()).isEqualByComparingTo("500");
        var payment=call("POST",path+"/payments",buyer,pay,200);
        call("PUT",offer,teacher,Collections.singletonMap("price",null),200);
        assertThat(call("GET",path+"/quote",buyer,null,200).path("amount").decimalValue()).isEqualByComparingTo("500");
        paid.set(new BigDecimal("50000"));
        verify(buyer,payment.path("id").asText(),Map.of(),200);
        var receipt=call("GET",path+"/receipt",buyer,null,200);
        assertThat(receipt.path("subtotal").decimalValue()).isEqualByComparingTo("10");
        assertThat(receipt.path("discountAmount").decimalValue()).isEqualByComparingTo("5");
    }

    @Test void expiredPaidSeatReturnsToAvailabilityAndLatePaymentCannotOverbook() throws Exception {
        String teacher=register("instructor"),first=register("student"),second=register("student");
        String slot=paidSlot(teacher);
        String checkout="/api/checkout/live-sessions/"+slot+"/order";
        var details=Map.of("goals","","timezone","UTC");
        String firstOrder=call("POST",checkout,first,details,200).path("id").asText();
        String attempt=start(first,firstOrder,"khalti",200).path("id").asText();
        db.update("UPDATE checkout_order SET seat_hold_until=0 WHERE id=?",firstOrder);
        assertThat(call("GET","/api/live-classes/slots",null,null,200).findValuesAsText("id")).contains(slot);
        assertThat(call("GET","/api/live-classes/discovery?subject=Music",null,null,200).findValuesAsText("slotId")).contains(slot);
        state.set("Pending");
        call("POST","/api/checkout/payments/"+attempt+"/resume",first,null,409);
        call("POST",checkout,second,details,200);
        state.set("Completed");
        verify(first,attempt,Map.of(),200);
        var receipt=call("GET","/api/checkout/orders/"+firstOrder+"/receipt",first,null,200);
        assertThat(receipt.at("/liveSession/bookingStatus").asText()).isEqualTo("needs_attention");
        assertThat(receipt.at("/payment/status").asText()).isEqualTo("completed");
        assertThat(call("GET","/api/live-classes/bookings",first,null,200)).isEmpty();
        assertThat(receipt.at("/supportRequests/0/status").asText()).isEqualTo("requested");
    }

    private String paidSlot(String teacher) throws Exception {
        call("PUT","/api/live-classes/teacher",teacher,Map.of("subject","Music","bio","Live lessons","languages","English"),200);
        return call("POST","/api/live-classes/slots",teacher,
            Map.of("start",System.currentTimeMillis()+3_600_000,"minutes",30,"meetingUrl","","capacity",1,
                "paidTitle","Private music lesson","paidPrice",10),201).path("id").asText();
    }

    @Test void khaltiUsesPaisaAndVerifiesBeforeIdempotentEnrollment() throws Exception {
        String buyer=register("student"),other=register("student"); long course=course(); String order=order(buyer,course);
        var quote=call("GET","/api/checkout/courses/"+course,buyer,null,200);
        assertThat(quote.get("currency").asText()).isEqualTo("NPR");
        assertThat(quote.get("amount").decimalValue()).isEqualByComparingTo("1000");
        var payment=start(buyer,order,"khalti",200); String id=payment.get("id").asText();
        assertThat(initiate.get().get("amount").asLong()).isEqualTo(100000);
        assertThat(initiate.get().get("return_url").asText()).endsWith("/checkout/orders/"+order+"/payment/"+id);
        assertThat(start(buyer,order,"khalti",200).get("id").asText()).isEqualTo(id);
        assertThat(starts.get()).isEqualTo(1);
        start(buyer,order,"esewa",409);
        verify(other,id,Map.of(),404);
        state.set("Pending");
        assertThat(verify(buyer,id,Map.of("status","Completed"),200).get("status").asText()).isEqualTo("pending");
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        state.set("Completed"); paid.set(new BigDecimal("1")); verify(buyer,id,Map.of(),502);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        paid.set(new BigDecimal("100000"));
        assertThat(verify(buyer,id,Map.of(),200).get("status").asText()).isEqualTo("completed");
        verify(buyer,id,Map.of(),200);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(1);
    }

    @Test void esewaSignsFormRejectsTamperedCallbackAndChecksStatus() throws Exception {
        String buyer=register("student"); long course=course(); String order=order(buyer,course);
        var payment=start(buyer,order,"esewa",200); String id=payment.get("id").asText();
        assertThat(payment.get("redirect").get("method").asText()).isEqualTo("GET");
        assertThat(payment.get("redirect").get("url").asText()).isEqualTo("https://rc-epay.esewa.com.np/epay?bookingId="+id);
        assertThat(call("GET","/api/checkout/payments/"+id,buyer,null,200).get("redirect")).isEqualTo(payment.get("redirect"));
        var fields=payment.get("redirect").get("fields");
        assertThat(fields.get("signature").asText()).isEqualTo(gateway.signature("total_amount=1000.00,transaction_uuid="+id+",product_code=TEST"));
        assertThat(payment.toString()).doesNotContain("test-secret");
        verify(buyer,id,Map.of("data",Base64.getEncoder().encodeToString("{}".getBytes(StandardCharsets.UTF_8))),400);
        state.set("PENDING"); paid.set(new BigDecimal("1000"));
        assertThat(verify(buyer,id,Map.of(),200).get("status").asText()).isEqualTo("pending");
        state.set("COMPLETE"); paid.set(new BigDecimal("1")); verify(buyer,id,Map.of(),502);
        var callback=new LinkedHashMap<String,String>();
        callback.put("transaction_code","code"); callback.put("status","COMPLETE"); callback.put("total_amount","1,000.00"); callback.put("transaction_uuid",id); callback.put("product_code","TEST");
        callback.put("signed_field_names","transaction_code,status,total_amount,transaction_uuid,product_code,signed_field_names");
        var parts=new ArrayList<String>(); for(String name:callback.get("signed_field_names").split(",")) parts.add(name+"="+callback.get(name));
        callback.put("signature",gateway.signature(String.join(",",parts)));
        paid.set(new BigDecimal("1000"));
        var valid=new HashMap<>(callback); callback.put("total_amount","2,000.00");
        verify(buyer,id,Map.of("data",Base64.getEncoder().encodeToString(JSON.writeValueAsBytes(callback))),400);
        assertThat(verify(buyer,id,Map.of("data",Base64.getEncoder().encodeToString(JSON.writeValueAsBytes(valid))),200).get("status").asText()).isEqualTo("completed");
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(1);
    }

    @Test void cancelledKhaltiAttemptAllowsFreshProviderAndRejectsChangedTotal() throws Exception {
        String buyer=register("student"); String order=order(buyer,course());
        call("POST","/api/checkout/orders/"+order+"/payments",buyer,Map.of("provider","khalti","expectedAmount",1,"expectedCurrency","NPR"),409);
        String id=start(buyer,order,"khalti",200).get("id").asText();
        state.set("User canceled"); assertThat(verify(buyer,id,Map.of(),200).get("status").asText()).isEqualTo("failed");
        assertThat(start(buyer,order,"esewa",200).get("id").asText()).isNotEqualTo(id);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
    }

    @Test void esewaResumeReopensSavedSessionAndExpiredAttemptGetsANewUuid() throws Exception {
        String buyer=register("student"),other=register("student"); String order=order(buyer,course());
        var first=start(buyer,order,"esewa",200); String id=first.get("id").asText();
        state.set("PENDING"); paid.set(new BigDecimal("1000"));
        call("POST","/api/checkout/payments/"+id+"/resume",other,null,404);
        var resumed=call("POST","/api/checkout/payments/"+id+"/resume",buyer,null,200);
        assertThat(resumed.get("redirect")).isEqualTo(first.get("redirect"));
        assertThat(esewaStarts.get()).isEqualTo(1);
        var legacy=JSON.convertValue(first.get("redirect"),new com.fasterxml.jackson.core.type.TypeReference<Map<String,Object>>(){});
        legacy.put("method","POST"); legacy.put("url","https://rc.esewa.com.np/api/epay/main/v2/form");
        db.update("UPDATE checkout_payment SET redirect_json=? WHERE id=?",JSON.writeValueAsString(legacy),id);
        call("POST","/api/checkout/payments/"+id+"/resume",buyer,null,409);
        assertThat(esewaStarts.get()).isEqualTo(1);
        state.set("NOT_FOUND");
        assertThat(call("POST","/api/checkout/payments/"+id+"/resume",buyer,null,200).get("status").asText()).isEqualTo("failed");
        var second=start(buyer,order,"esewa",200); String next=second.get("id").asText();
        assertThat(next).isNotEqualTo(id);
        assertThat(second.get("redirect").get("fields").get("transaction_uuid").asText()).isEqualTo(next);
        assertThat(esewaStarts.get()).isEqualTo(2);
        state.set("COMPLETE");
        assertThat(call("POST","/api/checkout/payments/"+next+"/resume",buyer,null,200).get("status").asText()).isEqualTo("completed");
        assertThat(esewaStarts.get()).isEqualTo(2);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(1);
    }

    @Test void uncertainInitiationCannotStartAnotherCharge() throws Exception {
        String buyer=register("student"); long course=course(); String order=order(buyer,course);
        rejectStart.set(true); start(buyer,order,"khalti",502);
        rejectStart.set(false); start(buyer,order,"khalti",409); start(buyer,order,"esewa",409);
        assertThat(starts.get()).isEqualTo(1);
        String attempt=call("GET","/api/checkout/courses/"+course,buyer,null,200).get("activeAttempt").asText();
        verify(buyer,attempt,Map.of(),409);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
    }

    @Test void onePaymentSettlesEveryCourseAndBlocksOverlappingCheckouts() throws Exception {
        String buyer=register("student"); long first=course(),second=course(),free=course(),untouched=course();
        db.update("UPDATE course SET price=0 WHERE id=?",free);
        for(long id:List.of(first,second,free,untouched)) call("PUT","/api/me/cart/"+id,buyer,null,200);
        var order=call("POST","/api/checkout/orders",buyer,Map.of("courseIds",List.of(first,second,free)),200);
        String orderId=order.get("id").asText();
        assertThat(order.get("amount").decimalValue()).isEqualByComparingTo("20");
        call("POST","/api/checkout/orders/"+orderId+"/complete",buyer,null,409);
        var payment=call("POST","/api/checkout/orders/"+orderId+"/payments",buyer,Map.of("provider","khalti","expectedAmount",2000,"expectedCurrency","NPR"),200);
        String id=payment.get("id").asText();
        assertThat(initiate.get().get("amount").asLong()).isEqualTo(200000);
        assertThat(payment.get("courseIds")).hasSize(3);
        assertThat(payment.get("orderId").asText()).isEqualTo(orderId);
        call("POST","/api/checkout/orders",buyer,Map.of("courseId",first),409);
        assertThat(call("GET","/api/checkout/pending",buyer,null,200)).hasSize(1);
        assertThat(call("GET","/api/me/notifications",buyer,null,200).get("total").asInt()).isZero();
        state.set("Pending"); paid.set(new BigDecimal("200000")); verify(buyer,id,Map.of(),200);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        state.set("Completed"); paid.set(new BigDecimal("100000")); verify(buyer,id,Map.of(),502);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        paid.set(new BigDecimal("200000")); verify(buyer,id,Map.of(),200); verify(buyer,id,Map.of(),200);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(3);
        assertThat(call("GET","/api/me/notifications",buyer,null,200).get("total").asInt()).isEqualTo(3);
        var cart=call("GET","/api/me/cart",buyer,null,200); assertThat(cart).hasSize(1); assertThat(cart.get(0).get("id").asLong()).isEqualTo(untouched);
        assertThat(call("GET","/api/checkout/pending",buyer,null,200)).isEmpty();
    }

    @Test void paypalChargesUsdCapturesOnlyApprovedOrdersAndRejectsUnsettledCaptures() throws Exception {
        String buyer=register("student"),other=register("student"); long course=course(); String order=order(buyer,course);
        call("POST","/api/checkout/orders/"+order+"/payments",buyer,Map.of("provider","paypal","expectedAmount",10,"expectedCurrency","NPR"),409);
        var payment=call("POST","/api/checkout/orders/"+order+"/payments",buyer,Map.of("provider","paypal","expectedAmount",10,"expectedCurrency","USD"),200);
        String id=payment.get("id").asText();
        assertThat(payment.get("currency").asText()).isEqualTo("USD");
        assertThat(payment.get("amount").decimalValue()).isEqualByComparingTo("10");
        assertThat(paypalCreate.get().get("purchase_units").get(0).get("amount").get("currency_code").asText()).isEqualTo("USD");
        assertThat(payment.toString()).doesNotContain("paypal-test-secret","paypal-test-access");
        verify(other,id,Map.of(),404);
        verify(buyer,id,Map.of("token","OTHER-ORDER","status","COMPLETED"),200);
        assertThat(captures.get()).isZero();
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        paypalState.set("APPROVED"); paypalAmount.set("1.00"); verify(buyer,id,Map.of(),502);
        paypalAmount.set("10.00"); paypalCurrency.set("NPR"); verify(buyer,id,Map.of(),502);
        assertThat(captures.get()).isZero();
        paypalCurrency.set("USD"); captureState.set("PENDING");
        assertThat(verify(buyer,id,Map.of(),200).get("status").asText()).isEqualTo("pending");
        assertThat(captures.get()).isEqualTo(1);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).isEmpty();
        captureState.set("COMPLETED");
        assertThat(verify(buyer,id,Map.of(),200).get("status").asText()).isEqualTo("completed");
        verify(buyer,id,Map.of(),200);
        assertThat(captures.get()).isEqualTo(1);
        assertThat(call("GET","/api/me/enrollments",buyer,null,200)).hasSize(1);
        var user=call("GET","/api/auth/me",other,null,200);
        var noRate=new PaymentService(db,gateway,JSON,checkoutOrders,BigDecimal.ZERO);
        var quote=noRate.quote(course,new AuthService.User(user.get("id").asText(),"Other","other@test.example","student"),new BigDecimal("10"));
        assertThat(quote.get("paymentAvailable")).isEqualTo(true);
    }
}
