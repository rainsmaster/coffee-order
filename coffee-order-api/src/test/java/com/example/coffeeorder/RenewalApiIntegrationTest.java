package com.example.coffeeorder;

import com.example.coffeeorder.dto.TwosomeCartAddResponse;
import com.example.coffeeorder.dto.TwosomeCartItemRequest;
import com.example.coffeeorder.dto.TwosomeCartItemResponse;
import com.example.coffeeorder.dto.TwosomeCartItemResult;
import com.example.coffeeorder.dto.TwosomeSessionResponse;
import com.example.coffeeorder.entity.Department;
import com.example.coffeeorder.entity.Team;
import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.repository.DepartmentRepository;
import com.example.coffeeorder.repository.MemberRepository;
import com.example.coffeeorder.repository.OrderRepository;
import com.example.coffeeorder.repository.TeamRepository;
import com.example.coffeeorder.repository.TwosomeMenuRepository;
import com.example.coffeeorder.service.TwosomeStoreIntegrationService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "admin.password=test-admin-password",
        "twosome.keepalive.enabled=false",
        "twosome.menu-refresh.enabled=false"
})
class RenewalApiIntegrationTest {

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private DepartmentRepository departmentRepository;
    @Autowired
    private TeamRepository teamRepository;
    @Autowired
    private TwosomeMenuRepository twosomeMenuRepository;
    @Autowired
    private MemberRepository memberRepository;
    @Autowired
    private OrderRepository orderRepository;
    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @MockitoBean
    private TwosomeStoreIntegrationService integrationService;

    private final Map<String, TwosomeSessionResponse> sessions = new HashMap<>();

    @BeforeEach
    void setUpExternalStub() {
        sessions.clear();
        when(integrationService.getSessionStatus(anyString())).thenAnswer(invocation ->
                sessions.getOrDefault(invocation.getArgument(0),
                        new TwosomeSessionResponse("NONE", null, null, 0L, null)));
        when(integrationService.addItemsToCart(anyString(), any())).thenAnswer(invocation ->
                new TwosomeCartAddResponse(1, 1, 0,
                        List.of(new TwosomeCartItemResult("테스트 Americano", "TEST-MENU", true, null))));
        when(integrationService.getCartItems(anyString())).thenReturn(List.of());
    }

    @Test
    void multipleOrdersAndSelectedRepresentativeFlow() throws Exception {
        Fixture first = createFixture("홍길동");
        Fixture second = createFixture(first.department(), "김대리", "SECOND-MENU");
        String firstOrder = createOrder(first, LocalDate.now());
        String secondOrder = createOrder(first, LocalDate.now());
        assertThat(secondOrder).isNotEqualTo(firstOrder);
        assertThat(jdbcTemplate.queryForObject(
                "select cast(order_date as varchar) from orders where id=?", String.class, firstOrder))
                .isEqualTo(LocalDate.now().toString());

        mockMvc.perform(get("/api/orders/today").param("departmentId", first.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].orderDate").value(LocalDate.now().toString()));

        Long firstRepId = registerRep(first.team());
        Long secondRepId = registerRep(second.team());
        mockMvc.perform(get("/api/reps").param("departmentId", first.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].twosomeStatus").value("NONE"))
                .andExpect(jsonPath("$[0].statusReason").value("로그인 필요"))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("pinHash"))))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("twosomePw"))));

        String firstSessionKey = TwosomeStoreIntegrationService.repSessionKey(firstRepId);
        sessions.put(firstSessionKey, new TwosomeSessionResponse("ACTIVE", "테스트점", null, 30L, null));
        Map<String, Object> cartRequest = Map.of(
                "targetRepMemberId", firstRepId,
                "items", List.of(Map.of("menuCd", "TEST-MENU", "upMenuCd", "TEST-MENU", "qty", 1)));
        mockMvc.perform(post("/api/rep/twosome/cart/add")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(cartRequest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(1));
        verify(integrationService).addItemsToCart(eq(firstSessionKey), any());

        mockMvc.perform(post("/api/orders/cart-reflected")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "orderIds", List.of(Long.valueOf(firstOrder), Long.valueOf(secondOrder)),
                                "targetRepMemberId", firstRepId))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updatedCount").value(2));
        assertThat(jdbcTemplate.queryForObject(
                "select cart_reflected_by from orders where id=?", Long.class, firstOrder))
                .isEqualTo(firstRepId);
        assertThat(jdbcTemplate.queryForObject(
                "select cast(order_date as varchar) from orders where id=?", String.class, firstOrder))
                .isEqualTo(LocalDate.now().toString());
        mockMvc.perform(get("/api/orders/today").param("departmentId", first.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].cartReflectedBy").value(firstRepId.intValue()))
                .andExpect(jsonPath("$[1].cartReflectedBy").value(firstRepId.intValue()));

        mockMvc.perform(get("/api/rep/twosome/cart").param("targetRepMemberId", firstRepId.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        mockMvc.perform(post("/api/rep/twosome/cart/add")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "targetRepMemberId", secondRepId, "items", List.of()))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("TARGET_REP_SESSION_REQUIRED"));
    }

    @Test
    void changingOrCancelingAnOrderRemovesItsPreviousDrinkFromCart() throws Exception {
        Fixture fixture = createFixture("변경주문자");
        TwosomeMenu nextMenu = createFixture(fixture.department(), "다른주문자", "NEXT-MENU").menu();
        Long repId = registerRep(fixture.team());
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(repId);
        sessions.put(sessionKey, new TwosomeSessionResponse("ACTIVE", "테스트점", null, 30L, null));
        TwosomeCartItemResponse line = new TwosomeCartItemResponse();
        line.setCartNo("cart-1");
        line.setCartDtlNo("1");
        line.setUpMenuCd(fixture.menu().getMenuCd());
        line.setQty(1);
        line.setCstmCnt(0);
        List<TwosomeCartItemResponse> cartLines = new ArrayList<>(List.of(line));
        when(integrationService.getCartItems(sessionKey)).thenAnswer(invocation -> List.copyOf(cartLines));
        doAnswer(invocation -> cartLines.remove(line))
                .when(integrationService).removeCartItem(sessionKey, "cart-1", "1");
        when(integrationService.getCartCustomList(sessionKey, "cart-1", "1"))
                .thenReturn(objectMapper.createArrayNode());
        String notice = "변경주문자 장바구니에서 '테스트 Americano' 1개를 뺐습니다.";

        String changed = createOrder(fixture, LocalDate.now());
        markCartReflected(changed, repId);
        mockMvc.perform(put("/api/orders/" + changed)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "menuType", "TWOSOME", "twosomeMenu", Map.of("id", nextMenu.getId())))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cartNotice").value(notice));
        verify(integrationService).removeCartItem(sessionKey, "cart-1", "1");

        cartLines.add(line);
        String canceled = createOrder(fixture, LocalDate.now());
        markCartReflected(canceled, repId);
        mockMvc.perform(delete("/api/orders/" + canceled).param("removeFromCart", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cartNotice").value(notice));
        verify(integrationService, times(2)).removeCartItem(sessionKey, "cart-1", "1");
    }

    @Test
    void doesNotTouchTheCartForOldScreensOrAlreadyCanceledOrders() throws Exception {
        Fixture fixture = createFixture("취소주문자");
        Long repId = registerRep(fixture.team());
        sessions.put(TwosomeStoreIntegrationService.repSessionKey(repId),
                new TwosomeSessionResponse("ACTIVE", "테스트점", null, 30L, null));
        String orderId = createOrder(fixture, LocalDate.now());
        markCartReflected(orderId, repId);
        clearInvocations(integrationService);

        mockMvc.perform(delete("/api/orders/" + orderId))
                .andExpect(status().isOk()).andExpect(jsonPath("$.cartNotice").isEmpty());
        mockMvc.perform(delete("/api/orders/" + orderId).param("removeFromCart", "true"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.cartNotice").isEmpty());
        mockMvc.perform(put("/api/orders/" + orderId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "twosomeMenu", Map.of("id", fixture.menu().getId())))))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error").value("이미 취소된 주문입니다."));

        verify(integrationService, never()).getCartItems(anyString());
    }

    @Test
    void marksOnlyUnchangedOrdersAsAddedAndNeverRevivesCanceledOnes() throws Exception {
        Fixture fixture = createFixture("담김주문자");
        Long repId = registerRep(fixture.team());
        Long menuId = fixture.menu().getId();
        String custom = "[{\"CSTM_CD\":\"1001\",\"ORD_CNT\":2}]";
        Long orderId = Long.valueOf(createOrder(fixture, LocalDate.now()));
        jdbcTemplate.update("update orders set variant_menu_cd='V1', cstm_info=? where id=?", custom, orderId);
        LocalDateTime now = LocalDateTime.now();

        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", null, repId)).contains(custom);
        assertThat(orderRepository.findAddableCustom(orderId, menuId, null, "", null, repId)).isEmpty();
        Long otherDepartmentRepId = registerRep(createFixture("다른부서대표").team());
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", null, otherDepartmentRepId)).isEmpty();
        assertThat(orderRepository.markReflected(orderId, menuId, "V1", "", "", null, "V1", repId, now)).isZero();
        assertThat(orderRepository.markReflected(orderId, menuId, "V2", "", custom, null, "V2", repId, now)).isZero();
        assertThat(orderRepository.markReflected(orderId, menuId, "V1", "", custom, null, "V1", repId, now)).isEqualTo(1);
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", null, repId)).isEmpty();
        // 두 대표가 동시에 담았으면 늦게 기록하는 쪽은 실패해 안내가 나간다
        assertThat(orderRepository.markReflected(orderId, menuId, "V1", "", custom, null, "V1", repId, now)).isZero();

        // 대표 연동이 없을 때 저장한 주문: 변형 코드가 없어 옵션으로 비교하고, 담으면서 확인한 코드를 채운다
        Long unresolved = Long.valueOf(createOrder(fixture, LocalDate.now()));
        jdbcTemplate.update("update orders set variant_menu_cd=null, variant_opts='010I,051T', cstm_info=null where id=?", unresolved);
        assertThat(orderRepository.findAddableCustom(unresolved, menuId, null, "010H,051T", null, repId)).isEmpty();
        assertThat(orderRepository.findAddableCustom(unresolved, menuId, null, "010I,051T", null, repId)).contains("");
        assertThat(orderRepository.markReflected(unresolved, menuId, null, "010H,051T", "", null, "V9", repId, now)).isZero();
        assertThat(orderRepository.markReflected(unresolved, menuId, null, "010I,051T", "", null, "V9", repId, now)).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("select variant_menu_cd from orders where id=?", String.class, unresolved))
                .isEqualTo("V9");

        String canceled = createOrder(fixture, LocalDate.now());
        mockMvc.perform(delete("/api/orders/" + canceled)).andExpect(status().isOk());
        markCartReflected(canceled, repId);
        assertThat(jdbcTemplate.queryForMap(
                "select del_yn, cart_reflected_by from orders where id=?", canceled))
                .containsEntry("DEL_YN", "Y").containsEntry("CART_REFLECTED_BY", null);
    }

    @Test
    void addsAnOrderAgainOnlyWhileItIsUnpaidAndUnchangedSinceTheScreenReadIt() throws Exception {
        Fixture fixture = createFixture("다시담기주문자");
        Long repId = registerRep(fixture.team());
        Long menuId = fixture.menu().getId();
        String order = createOrder(fixture, LocalDate.now());
        Long orderId = Long.valueOf(order);
        jdbcTemplate.update("update orders set variant_menu_cd='V1' where id=?", orderId);
        markCartReflected(order, repId);
        JsonNode shown = readJson(mockMvc.perform(get("/api/orders/today")
                        .param("departmentId", fixture.department().getId().toString()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get(0);
        LocalDateTime seen = objectMapper.readValue("{\"cartReflectedAt\":" + shown.get("cartReflectedAt") + "}",
                TwosomeCartItemRequest.class).getCartReflectedAt();

        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", null, repId)).isEmpty();
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", seen, repId)).isPresent();
        // 화면을 읽은 뒤 결제한 주문은 다시 담지 않고, 그 결제가 취소되면 다시 담을 수 있다
        jdbcTemplate.update("update orders set external_order_id=1, external_order_status='30' where id=?", orderId);
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", seen, repId)).isEmpty();
        jdbcTemplate.update("update orders set external_order_status='80' where id=?", orderId);
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", seen, repId)).isPresent();

        // 두 사람이 함께 누르거나 같은 화면에서 또 누르면 처음 한 번만 담긴다
        assertThat(orderRepository.markReflected(orderId, menuId, "V1", "", "", seen, "V1", repId, seen.plusSeconds(1)))
                .isEqualTo(1);
        assertThat(orderRepository.findAddableCustom(orderId, menuId, "V1", "", seen, repId)).isEmpty();
        assertThat(orderRepository.markReflected(orderId, menuId, "V1", "", "", seen, "V1", repId, seen.plusSeconds(2)))
                .isZero();
    }

    @Test
    void rejectsOrdersForDeletedMembersDepartmentsAndMenus() throws Exception {
        Fixture noMember = createFixture("삭제팀원");
        noMember.team().setDelYn("Y");
        teamRepository.save(noMember.team());
        Fixture noDepartment = createFixture("부서삭제팀원");
        noDepartment.department().setDelYn("Y");
        departmentRepository.save(noDepartment.department());
        Fixture noMenu = createFixture("메뉴종료팀원");
        noMenu.menu().setDelYn("Y");
        twosomeMenuRepository.save(noMenu.menu());

        for (Fixture fixture : List.of(noMember, noDepartment, noMenu)) {
            mockMvc.perform(post("/api/orders")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(Map.of(
                                    "departmentId", fixture.department().getId(), "teamId", fixture.team().getId(),
                                    "twosomeMenuId", fixture.menu().getId()))))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.error").isNotEmpty());
        }
    }

    @Test
    void listsMenusWithoutACategory() throws Exception {
        TwosomeMenu menu = createFixture("분류없음").menu();
        menu.setMidNm(null);
        twosomeMenuRepository.save(menu);

        mockMvc.perform(get("/api/twosome-menus"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$['기타'][*].menuCd", org.hamcrest.Matchers.hasItem(menu.getMenuCd())));
    }

    @Test
    void readsPersonalOptionCountsSentAsText() throws Exception {
        Fixture fixture = createFixture("옵션주문자");
        Long repId = registerRep(fixture.team());
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(repId);
        sessions.put(sessionKey, new TwosomeSessionResponse("ACTIVE", "테스트점", null, 30L, null));
        when(integrationService.getCartCustomList(sessionKey, "cart-1", "1")).thenReturn(
                objectMapper.readTree("[{\"CSTM_NM\":\"샷 추가\",\"PRICE\":600.0,\"CSTM_ORD_CNT\":\"2\"}]"));

        mockMvc.perform(post("/api/rep/twosome/cart/custom-list")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "cartNo", "cart-1", "cartDtlNo", "1", "targetRepMemberId", repId))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].price").value(600))
                .andExpect(jsonPath("$[0].cnt").value(2));
    }

    @Test
    void pastOrdersRemainQueryableByDate() throws Exception {
        Fixture fixture = createFixture("과거주문자");
        LocalDate pastDate = LocalDate.now().minusDays(2);
        createOrder(fixture, pastDate);

        mockMvc.perform(get("/api/orders")
                        .param("date", pastDate.toString())
                        .param("departmentId", fixture.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].teamName").value("과거주문자"))
                .andExpect(jsonPath("$[0].menuName").value("테스트 Americano"));
        mockMvc.perform(get("/api/orders/today").param("departmentId", fixture.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void releaseNotesAndLegacyAdminRedirect() throws Exception {
        JsonNode login = readJson(mockMvc.perform(post("/api/admin/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("password", "test-admin-password"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
        String adminToken = login.get("token").asText();
        String version = "test-" + UUID.randomUUID();
        Map<String, Object> note = Map.of(
                "version", version,
                "title", "리뉴얼 안내",
                "summary", "다중 주문과 대표 선택",
                "content", "새 기능\n다중 주문\n개선 사항\n대표별 장바구니",
                "published", true);
        JsonNode created = readJson(mockMvc.perform(post("/api/admin/release-notes")
                        .header("X-Admin-Token", adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(note)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.publishedAt").isNotEmpty())
                .andReturn().getResponse().getContentAsString());
        String draftVersion = "draft-" + UUID.randomUUID();
        mockMvc.perform(post("/api/admin/release-notes")
                        .header("X-Admin-Token", adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "version", draftVersion,
                                "title", "비공개 안내",
                                "summary", "비공개 요약",
                                "content", "비공개 내용",
                                "published", false))))
                .andExpect(status().isCreated());

        mockMvc.perform(get("/api/release-notes"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].version", org.hamcrest.Matchers.hasItem(version)))
                .andExpect(jsonPath("$[*].version", org.hamcrest.Matchers.not(org.hamcrest.Matchers.hasItem(draftVersion))));
        mockMvc.perform(get("/api/release-notes/latest"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(version));
        mockMvc.perform(get("/api/release-notes/{id}", created.get("id").asLong()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content").value(note.get("content")));
        mockMvc.perform(get("/api/admin/release-notes")
                        .header("X-Admin-Token", "expired-admin-token"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("ADMIN_AUTH_FAILED"));
        mockMvc.perform(get("/admin"))
                .andExpect(status().is3xxRedirection())
                .andExpect(header().string("Location", "/?manageTab=reps"));
    }

    @Test
    void deletingMembersAlsoReleasesTheirRepresentatives() throws Exception {
        Fixture first = createFixture("첫째");
        Fixture second = createFixture(first.department(), "둘째", "RELEASE-MENU");
        Long firstRep = registerRep(first.team());
        Long secondRep = registerRep(second.team());
        jdbcTemplate.update("update member set twosome_id = 'saved', twosome_pw = 'saved' where id in (?, ?)",
                firstRep, secondRep);

        mockMvc.perform(delete("/api/teams/" + first.team().getId())).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/reps").param("departmentId", first.department().getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id", org.hamcrest.Matchers.contains(secondRep.intValue())));
        mockMvc.perform(delete("/api/departments/" + first.department().getId())).andExpect(status().isNoContent());

        assertThat(jdbcTemplate.queryForObject("select count(*) from member where id in (?, ?)"
                + " and del_yn = 'Y' and twosome_id is null and twosome_pw is null", Integer.class, firstRep, secondRep))
                .isEqualTo(2);
        verify(integrationService).logout("rep:" + firstRep);
        verify(integrationService).logout("rep:" + secondRep);
    }

    @Test
    void changingPinEndsOtherLogins() throws Exception {
        Long repId = registerRep(createFixture("대표").team());
        String thisDevice = loginRep(repId);
        String otherDevice = loginRep(repId);

        mockMvc.perform(post("/api/rep/pin/change").header("X-Rep-Token", thisDevice)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"currentPin\":\"123456\",\"newPin\":\"654321\"}"))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/rep/me").header("X-Rep-Token", thisDevice)).andExpect(status().isOk());
        mockMvc.perform(get("/api/rep/me").header("X-Rep-Token", otherDevice))
                .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error").value("AUTH_FAILED"));
    }

    @Test
    void rejectsInvalidValuesOnCreateAndUpdate() throws Exception {
        Fixture fixture = createFixture("홍길동");
        mockMvc.perform(put("/api/teams/" + fixture.team().getId())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"  \"}"))
                .andExpect(status().isBadRequest());
        assertThat(teamRepository.findById(fixture.team().getId()).orElseThrow().getName()).isEqualTo("홍길동");

        Map<String, String> suggestion = new HashMap<>(Map.of(
                "title", "제목", "content", "내용", "author", "홍길동", "password", "1234"));
        String suggestionPath = "/api/suggestions/" + readJson(mockMvc.perform(post("/api/suggestions")
                        .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(suggestion)))
                .andReturn().getResponse().getContentAsString()).get("id").asLong();
        suggestion.put("title", " ");
        mockMvc.perform(put(suggestionPath)
                        .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(suggestion)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("제목을 입력해주세요."));

        String adminToken = readJson(mockMvc.perform(post("/api/admin/login")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"password\":\"test-admin-password\"}"))
                .andReturn().getResponse().getContentAsString()).get("token").asText();
        Map<String, Object> note = new HashMap<>(Map.of(
                "version", "dup-" + UUID.randomUUID(), "title", "제목", "summary", "요약", "content", "내용"));
        for (var expected : List.of(status().isCreated(), status().isBadRequest())) { // 같은 버전 두 번
            mockMvc.perform(post("/api/admin/release-notes").header("X-Admin-Token", adminToken)
                            .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(note)))
                    .andExpect(expected);
        }
        note.remove("title");
        mockMvc.perform(post("/api/admin/release-notes").header("X-Admin-Token", adminToken)
                        .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(note)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("버전, 제목, 요약, 내용을 모두 입력해주세요."));
    }

    @Test
    void missingImagesAreNotCached() throws Exception {
        mockMvc.perform(get("/images/twosome/missing-image.png.webp"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    private String createOrder(Fixture fixture, LocalDate orderDate) throws Exception {
        Map<String, Object> request = new HashMap<>();
        request.put("departmentId", fixture.department().getId());
        request.put("teamId", fixture.team().getId());
        request.put("twosomeMenuId", fixture.menu().getId());
        request.put("orderDate", orderDate.toString());
        request.put("personalOption", "아이스");
        JsonNode response = readJson(mockMvc.perform(post("/api/orders")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString());
        return response.get("id").asText();
    }

    private void markCartReflected(String orderId, Long repMemberId) throws Exception {
        mockMvc.perform(post("/api/orders/cart-reflected")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "orderIds", List.of(Long.valueOf(orderId)), "targetRepMemberId", repMemberId))))
                .andExpect(status().isOk());
    }

    private String loginRep(Long repId) throws Exception {
        return readJson(mockMvc.perform(post("/api/rep/login")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of("memberId", repId, "pin", "123456"))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).get("token").asText();
    }

    private Long registerRep(Team team) throws Exception {
        mockMvc.perform(post("/api/rep/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(Map.of(
                                "teamId", team.getId(), "pin", "123456"))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.token").isNotEmpty());
        return memberRepository.findByTeam_IdAndDelYn(team.getId(), "N").orElseThrow().getId();
    }

    private Fixture createFixture(String memberName) {
        Department department = new Department();
        department.setName("테스트부서-" + UUID.randomUUID());
        department = departmentRepository.save(department);
        return createFixture(department, memberName, "TEST-MENU");
    }

    private Fixture createFixture(Department department, String memberName, String menuCode) {
        Team team = new Team();
        team.setDepartment(department);
        team.setName(memberName);
        team = teamRepository.save(team);
        TwosomeMenu menu = new TwosomeMenu();
        menu.setMenuCd(menuCode + "-" + team.getId());
        menu.setMenuNm("테스트 Americano");
        menu.setMidNm("커피");
        menu.setSaleAmt(4500);
        menu.setSalesPsblQty(10);
        menu = twosomeMenuRepository.save(menu);
        return new Fixture(department, team, menu);
    }

    private JsonNode readJson(String content) throws Exception {
        return objectMapper.readTree(content);
    }

    private record Fixture(Department department, Team team, TwosomeMenu menu) {
    }
}
