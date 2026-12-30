package com.example.coffeeorder.service;

import com.example.coffeeorder.dto.OrderResponseDto;
import com.example.coffeeorder.dto.TwosomeCartItemResponse;
import com.example.coffeeorder.dto.TwosomeCartQtyAdjustRequest;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.repository.MemberRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class OrderCartServiceTest {

    private static final String SHOT = "[{\"CSTM_GRP_CD\":\"1001\",\"TYPE_ADD_CD\":\"10\",\"CSTM_ADD_CD\":\"10\","
            + "\"TYPE_CHG_CD\":\"\",\"CSTM_CHG_CD\":\"\",\"CSTM_ORD_CNT\":1}]";
    private static final LocalDateTime PAID_AT = LocalDateTime.of(2026, 12, 29, 11, 0);

    @Mock
    private OrderService orderService;
    @Mock
    private MemberRepository memberRepository;
    @Mock
    private TwosomeStoreIntegrationService cart;
    @Mock
    private DistributedLockService lockService;

    private final ObjectMapper objectMapper = new ObjectMapper();
    private OrderCartService service;

    @BeforeEach
    void setUp() {
        lenient().when(lockService.tryWithLock(eq("twosome:payment-observer:lock:rep:1"), any(), any(), any()))
                .thenAnswer(invocation -> Optional.ofNullable(((Supplier<?>) invocation.getArgument(3)).get()));
        lenient().when(cart.getCartCustomList(anyString(), anyString(), anyString()))
                .thenReturn(objectMapper.createArrayNode());
        service = new OrderCartService(orderService, memberRepository, cart, lockService, objectMapper);
    }

    @Test
    void removesTheLineWhenOnlyThisOrderIsInCart() {
        when(cart.getCartItems("rep:1")).thenReturn(
                List.of(line("1", "LATTE", 1), line("2", "AMERICANO", 1)), List.of(line("1", "LATTE", 1)));

        assertThat(service.removeFromCart(order(null))).isEqualTo("대표 장바구니에서 '아메리카노' 1개를 뺐습니다.");

        verify(cart).removeCartItem("rep:1", "10", "2");
    }

    @Test
    void keepsOtherPeoplesDrinksWhenTheLineIsMerged() {
        when(cart.getCartItems("rep:1")).thenReturn(
                List.of(line("1", "AMERICANO", 3)), List.of(line("2", "AMERICANO", 2)));
        when(orderService.findTodayOrders()).thenReturn(List.of(other(101L, null), other(102L, null)));

        assertThat(service.removeFromCart(order(null))).contains("1개를 뺐습니다");

        verify(cart).adjustCartItemQty("rep:1", "10", new TwosomeCartQtyAdjustRequest("1", 2, List.of(), 3));
        verify(cart, never()).removeCartItem(anyString(), anyString(), anyString());
    }

    @Test
    void doesNotTouchTheCartWhenOnlyOtherPeoplesDrinksRemain() {
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line("1", "AMERICANO", 1)), List.of());
        when(orderService.findTodayOrders()).thenReturn(List.of(other(101L, null)));

        assertThat(service.removeFromCart(order(null))).contains("1개는 다른 주문분으로 보여 빼지 않았습니다");
        assertThat(service.removeFromCart(order(null))).contains("항목이 없어 빼지 않았습니다");

        verifyCartUntouched();
    }

    @Test
    void removesOnlyTheLineWithTheSamePersonalOptions() throws Exception {
        when(cart.getCartItems("rep:1")).thenReturn(
                List.of(line("1", "AMERICANO", 1), line("2", "AMERICANO", 1)), List.of(line("1", "AMERICANO", 1)));
        when(cart.getCartCustomList("rep:1", "10", "2")).thenReturn(objectMapper.readTree(SHOT));
        when(orderService.findTodayOrders()).thenReturn(List.of(other(101L, null)));

        assertThat(service.removeFromCart(order(SHOT))).contains("1개를 뺐습니다");

        verify(cart).removeCartItem("rep:1", "10", "2");
    }

    @Test
    void comparesOptionsWhenTheOrderHasNoVariantCode() {
        OrderResponseDto order = order(null);
        order.setVariantMenuCd(null);
        order.setVariantOpts("010I,020L");
        TwosomeCartItemResponse hot = line("1", "HOT", 1);
        hot.setMenuOptVal("010H,020L");
        TwosomeCartItemResponse ice = line("2", "ICE", 1);
        ice.setMenuOptVal("010I,020L");
        when(cart.getCartItems("rep:1")).thenReturn(List.of(hot, ice), List.of(hot));

        assertThat(service.removeFromCart(order)).contains("1개를 뺐습니다");

        verify(cart).removeCartItem("rep:1", "10", "2");
    }

    @Test
    void doesNotTouchTheCartForAPaidOrder() {
        OrderResponseDto paid = order(null);
        paid.setCartReflectedAt(PAID_AT.minusMinutes(5));
        paid.setExternalOrderLinkedAt(PAID_AT);

        assertThat(service.removeFromCart(paid)).contains("이미 투썸에서 주문한 것으로 기록돼");

        verifyCartUntouched();
    }

    @Test
    void countsPaidOrdersOnlyWhenTheyWerePutInCartAgain() {
        Order paid = other(101L, null);
        paid.setCartReflectedAt(PAID_AT.minusMinutes(5));
        paid.setExternalOrderLinkedAt(PAID_AT);
        when(orderService.findTodayOrders()).thenReturn(List.of(paid));
        when(cart.getCartItems("rep:1")).thenReturn(
                List.of(line("1", "AMERICANO", 1)), List.of(), List.of(line("1", "AMERICANO", 1)));

        assertThat(service.removeFromCart(order(null))).contains("1개를 뺐습니다");

        paid.setCartReflectedAt(PAID_AT.plusMinutes(5));
        assertThat(service.removeFromCart(order(null))).contains("다른 주문분으로 보여 빼지 않았습니다");
    }

    @Test
    void tellsWhyAndAsksToCheckTheCartWhenRemovalFails() {
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line("1", "AMERICANO", 3)), List.of());
        doThrow(new TwosomeStoreException("기존 3개를 지운 뒤 다시 담지 못했습니다."))
                .when(cart).adjustCartItemQty(eq("rep:1"), eq("10"), any());

        assertThat(service.removeFromCart(order(null))).isEqualTo("대표 장바구니에서 '아메리카노' 1개를 제대로 빼지 못했습니다"
                + "(빼기 전 3개, 지금 0개). 기존 3개를 지운 뒤 다시 담지 못했습니다. 실제 장바구니 수량을 확인해주세요.");
    }

    @Test
    void reportsSuccessWhenOnlyTheResponseWasLost() {
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line("1", "AMERICANO", 1)), List.of());
        doThrow(new TwosomeStoreException("응답 없음")).when(cart).removeCartItem("rep:1", "10", "1");

        assertThat(service.removeFromCart(order(null))).isEqualTo("대표 장바구니에서 '아메리카노' 1개를 뺐습니다.");
    }

    @Test
    void keepsTheFirstReasonWhenTheCartCannotBeReadAgain() {
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line("1", "AMERICANO", 1)))
                .thenThrow(new TwosomeStoreException("재조회 실패"));
        doThrow(new TwosomeStoreException("삭제 실패.")).when(cart).removeCartItem("rep:1", "10", "1");

        assertThat(service.removeFromCart(order(null))).isEqualTo("대표 장바구니에서 '아메리카노' 1개를 뺐는지 확인하지 못했습니다"
                + "(빼기 전 1개). 삭제 실패. 실제 장바구니 수량을 확인해주세요.");
    }

    @Test
    void doesNotClaimSuccessWhenTheCartDidNotChange() {
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line("1", "AMERICANO", 1)));

        assertThat(service.removeFromCart(order(null)))
                .contains("(빼기 전 1개, 지금 1개)").contains("실제 장바구니 수량을 확인해주세요");
    }

    @Test
    void doesNotTouchTheCartWhenPersonalOptionsCannotBeRead() {
        TwosomeCartItemResponse line = line("1", "AMERICANO", 1);
        line.setCstmCnt(1);
        when(cart.getCartItems("rep:1")).thenReturn(List.of(line));

        assertThat(service.removeFromCart(order(null))).contains("퍼스널 옵션을 확인하지 못했습니다");

        verifyCartUntouched();
    }

    @Test
    void doesNotTouchTheCartWithoutTheLock() {
        when(lockService.tryWithLock(anyString(), any(), any(), any())).thenReturn(Optional.empty());

        assertThat(service.removeFromCart(order(null))).contains("장바구니 작업이 끝나지 않았습니다");

        verifyCartUntouched();
    }

    @Test
    void ignoresOrdersThatWereNeverPutInCart() {
        OrderResponseDto order = order(null);
        order.setCartReflectedBy(null);

        assertThat(service.removeFromCart(order)).isNull();
        verifyCartUntouched();
    }

    private void verifyCartUntouched() {
        verify(cart, never()).removeCartItem(anyString(), anyString(), anyString());
        verify(cart, never()).adjustCartItemQty(anyString(), anyString(), any());
    }

    private OrderResponseDto order(String cstmInfo) {
        OrderResponseDto order = new OrderResponseDto();
        order.setId(100L);
        order.setMenuName("아메리카노");
        order.setCartReflectedBy(1L);
        order.setTwosomeMenuCode("BASE");
        order.setVariantMenuCd("AMERICANO");
        order.setCstmInfo(cstmInfo);
        return order;
    }

    private Order other(Long id, String cstmInfo) {
        TwosomeMenu menu = new TwosomeMenu();
        menu.setMenuCd("BASE");
        Order order = new Order();
        order.setId(id);
        order.setTwosomeMenu(menu);
        order.setCartReflectedBy(1L);
        order.setVariantMenuCd("AMERICANO");
        order.setCstmInfo(cstmInfo);
        return order;
    }

    private TwosomeCartItemResponse line(String cartDtlNo, String menuCd, int qty) {
        TwosomeCartItemResponse line = new TwosomeCartItemResponse();
        line.setCartNo("10");
        line.setCartDtlNo(cartDtlNo);
        line.setMenuCd(menuCd);
        line.setUpMenuCd("BASE");
        line.setQty(qty);
        line.setCstmCnt(0);
        return line;
    }
}
