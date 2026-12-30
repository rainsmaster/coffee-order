package com.example.coffeeorder.service;

import com.example.coffeeorder.dto.TwosomeCartItemResponse;
import com.example.coffeeorder.dto.TwosomeSessionResponse;
import com.example.coffeeorder.entity.Department;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.entity.Team;
import com.example.coffeeorder.repository.DepartmentRepository;
import com.example.coffeeorder.repository.OrderRepository;
import com.example.coffeeorder.repository.TeamRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;

import javax.sql.DataSource;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** 요청 하나가 끝까지 같은 영속성 컨텍스트를 쓰는 실제 조건에서 결제한 주문을 연결한다. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "admin.password=test-admin-password",
        "twosome.keepalive.enabled=false",
        "twosome.menu-refresh.enabled=false"
})
class TwosomePaymentLinkIntegrationTest {

    @Autowired
    private MockMvc mockMvc;
    @Autowired
    private ObjectMapper objectMapper;
    @Autowired
    private DepartmentRepository departmentRepository;
    @Autowired
    private TeamRepository teamRepository;
    @Autowired
    private RepAuthService repAuthService;
    @Autowired
    private OrderRepository orderRepository;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private StringRedisTemplate stringRedisTemplate;

    @MockitoBean
    private TwosomeStoreIntegrationService integrationService;

    private Team team;
    private String token;
    private Long repId;
    private String key;
    private String ordNo;

    @BeforeEach
    void signInRep() throws Exception {
        Department department = new Department();
        department.setName("결제 연결 시험");
        team = new Team();
        team.setDepartment(departmentRepository.save(department));
        team.setName("대표");
        token = repAuthService.registerRep(teamRepository.save(team).getId(), "123456").token();
        repId = repAuthService.resolveByToken(token).getId();
        key = "rep:" + repId;
        ordNo = "ORD-" + repId;
        when(integrationService.getSessionStatus(key))
                .thenReturn(new TwosomeSessionResponse("ACTIVE", null, null, 20L, null));
        payWhileWatching("");
    }

    /** 메뉴 A 1개를 담은 장바구니를 지켜보다가, 결제가 끝나 장바구니가 비고 주문내역에 주문이 생긴 상태 */
    private void payWhileWatching(String customOption) throws Exception {
        TwosomeCartItemResponse cartItem = new TwosomeCartItemResponse();
        cartItem.setCartNo("cart");
        cartItem.setCartDtlNo("1");
        cartItem.setMenuCd("A");
        cartItem.setQty(1);
        when(integrationService.getCartItems(key)).thenReturn(List.of(cartItem));
        when(integrationService.getCartCustomList(key, "cart", "1"))
                .thenReturn(objectMapper.readTree("[" + customOption + "]"));
        when(integrationService.getOrderHistory(any(), any(), any(), anyInt())).thenReturn(result(""));
        call("reset").andExpect(jsonPath("$.status").value("WATCHING"));

        when(integrationService.getCartItems(key)).thenReturn(List.of());
        when(integrationService.getOrderHistory(any(), any(), any(), anyInt())).thenReturn(result(
                "{\"ORD_NO\":\"" + ordNo + "\",\"STORE_NM\":\"CJENM커머스부문점\",\"ORD_STAT_GBCD\":\"30\"}"));
        when(integrationService.getOrderCustomList(key, ordNo, "1")).thenReturn(result(customOption));
        when(integrationService.getOrderDetailHtml(key, ordNo)).thenReturn(detail("접수"));
    }

    @Test
    void failedPaymentLinkIsHeldAndLinkedOnTheNextCheck() throws Exception {
        // 안내 문구가 컬럼보다 길어 저장하지 못한다
        when(integrationService.getOrderDetailHtml(key, ordNo)).thenReturn(detail("가".repeat(600)));
        call("refresh")
                .andExpect(jsonPath("$.status").value("HOLD"))
                .andExpect(jsonPath("$.observation.holdReason").value("주문을 저장하지 못해 자동 연결하지 않았습니다."));

        when(integrationService.getOrderDetailHtml(key, ordNo)).thenReturn(detail("접수"));
        call("refresh")
                .andExpect(jsonPath("$.status").value("LINKED"))
                .andExpect(jsonPath("$.orders[0].ordNo").value(ordNo));
    }

    @Test
    void linksOnlyTheLatestOrderOfThePaidMenu() throws Exception {
        Long removedFromCart = addedOrder("A", null, LocalDateTime.now().minusHours(5));
        Long paid = addedOrder("A", null, LocalDateTime.now().minusHours(1));
        Long notPaid = addedOrder("B", null, LocalDateTime.now());

        call("refresh").andExpect(jsonPath("$.status").value("LINKED"));

        assertThat(orderRepository.findAllById(List.of(removedFromCart, paid, notPaid)))
                .filteredOn(order -> ordNo.equals(order.getExternalOrderNo()))
                .extracting(Order::getId).containsExactly(paid);
    }

    @Test
    void linksOnlyTheOrderWithThePaidPersonalOption() throws Exception {
        // 조정 옵션은 수량 0으로 담고, 투썸은 1로 돌려준다
        String lessIce = "{\"CSTM_GRP_CD\":\"20\",\"TYPE_CHG_CD\":\"C\",\"CSTM_CHG_CD\":\"LESS_ICE\",\"CSTM_ORD_CNT\":";
        payWhileWatching(lessIce + "1}");
        Long paid = addedOrder("A", "[" + lessIce + "0}]", LocalDateTime.now().minusHours(2));
        Long plain = addedOrder("A", null, LocalDateTime.now().minusHours(1));
        Long unreadable = addedOrder("A", "{", LocalDateTime.now());

        call("refresh").andExpect(jsonPath("$.status").value("LINKED"));

        assertThat(orderRepository.findAllById(List.of(paid, plain, unreadable)))
                .filteredOn(order -> ordNo.equals(order.getExternalOrderNo()))
                .extracting(Order::getId).containsExactly(paid);
    }

    @Test
    void doesNotHoldADatabaseConnectionWhileWaitingForTwosome() throws Exception {
        HikariPoolMXBean pool = dataSource.unwrap(HikariDataSource.class).getHikariPoolMXBean();
        List<Integer> connectionsInUse = new ArrayList<>();
        when(integrationService.getCartItems(key)).thenAnswer(invocation -> {
            connectionsInUse.add(pool.getActiveConnections());
            return List.of();
        });

        call("refresh");

        assertThat(connectionsInUse).isNotEmpty().containsOnly(0);
    }

    private Long addedOrder(String menuCd, String cstmInfo, LocalDateTime addedAt) {
        Order order = new Order();
        order.setTeam(team);
        order.setDepartment(team.getDepartment());
        order.setOrderDate(LocalDate.now());
        order.setVariantMenuCd(menuCd);
        order.setCstmInfo(cstmInfo);
        order.setCartReflectedBy(repId);
        order.setCartReflectedAt(addedAt);
        return orderRepository.save(order).getId();
    }

    private String detail(String message) {
        return "<div class='product_list'><div class='list_item'><input id='menuCd_" + ordNo + "1' value='A'>"
                + "<input id='menuOrdCnt_" + ordNo + "1' value='1'></div></div>"
                + "<div class='message_box'><p class='message'>" + message + "</p></div>";
    }

    private JsonNode result(String rows) throws Exception {
        return objectMapper.readTree("{\"queryCode\":1000,\"fetchResultListSet\":[" + rows + "]}");
    }

    private ResultActions call(String action) throws Exception {
        stringRedisTemplate.delete("twosome:payment-observer:refresh:" + key); // 연속 조회 제한을 풀어 바로 다시 확인한다
        return mockMvc.perform(post("/api/rep/twosome/orders/" + action).header("X-Rep-Token", token))
                .andExpect(status().isOk());
    }
}
