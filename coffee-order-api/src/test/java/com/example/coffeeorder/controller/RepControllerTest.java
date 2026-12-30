package com.example.coffeeorder.controller;

import com.example.coffeeorder.dto.TwosomeCartAddRequest;
import com.example.coffeeorder.dto.TwosomeCartAddResponse;
import com.example.coffeeorder.dto.TwosomeCartItemRequest;
import com.example.coffeeorder.dto.TwosomeCartItemResult;
import com.example.coffeeorder.dto.TwosomeLoginRequest;
import com.example.coffeeorder.dto.TwosomeSessionResponse;
import com.example.coffeeorder.entity.Member;
import com.example.coffeeorder.exception.AuthException;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.repository.MemberRepository;
import com.example.coffeeorder.service.RepAuthService;
import com.example.coffeeorder.service.TwosomeStoreIntegrationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class RepControllerTest {

    @Mock
    private RepAuthService repAuthService;
    @Mock
    private MemberRepository memberRepository;
    @Mock
    private TwosomeStoreIntegrationService integrationService;
    @Mock
    private com.example.coffeeorder.service.TwosomePaymentObservationService paymentObservationService;
    @Mock
    private com.example.coffeeorder.service.DistributedLockService lockService;

    private RepController controller;

    @BeforeEach
    void setUp() {
        org.mockito.Mockito.lenient().when(lockService.tryWithLock(
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any()))
                .thenAnswer(invocation -> java.util.Optional.of(
                        ((java.util.function.Supplier<?>) invocation.getArgument(3)).get()));
        controller = new RepController(repAuthService, memberRepository, integrationService,
                paymentObservationService, lockService);
    }

    @Test
    void selectedRepresentativeSessionIsUsedWithoutSharingToken() {
        Member member = new Member();
        member.setId(42L);
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(42L);
        when(repAuthService.requireActiveMember(42L)).thenReturn(member);
        when(integrationService.getSessionStatus(sessionKey))
                .thenReturn(new TwosomeSessionResponse("ACTIVE", "테스트점", null, 20L, null));
        TwosomeCartAddRequest request = new TwosomeCartAddRequest();
        request.setTargetRepMemberId(42L);
        request.setItems(List.of());
        when(integrationService.addItemsToCart(sessionKey, request))
                .thenReturn(new TwosomeCartAddResponse(0, 0, 0, List.of()));

        controller.addToCart(null, request);

        verify(integrationService).addItemsToCart(sessionKey, request);
        verify(repAuthService, never()).resolveByToken(null);
    }

    @Test
    void watchesPaymentOnlyForOrdersThatWereAdded() {
        Member member = new Member();
        member.setId(42L);
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(42L);
        when(repAuthService.requireActiveMember(42L)).thenReturn(member);
        when(integrationService.getSessionStatus(sessionKey))
                .thenReturn(new TwosomeSessionResponse("ACTIVE", "테스트점", null, 20L, null));
        TwosomeCartAddRequest request = new TwosomeCartAddRequest(42L, List.of(
                item(101L), item(102L), item(null)));
        TwosomeCartAddResponse added = new TwosomeCartAddResponse(3, 2, 1, List.of(
                new TwosomeCartItemResult("A", "1", true, null),
                new TwosomeCartItemResult("B", "1", false, "실패"),
                new TwosomeCartItemResult("C", "1", true, null)));
        when(integrationService.addItemsToCart(sessionKey, request)).thenReturn(added);
        when(paymentObservationService.startObservation(42L, List.of(101L)))
                .thenThrow(new TwosomeStoreException("투썸 응답 없음"));

        assertThat(controller.addToCart(null, request).getBody()).isSameAs(added);

        org.mockito.InOrder order = org.mockito.Mockito.inOrder(paymentObservationService, integrationService);
        order.verify(paymentObservationService).linkPaidOrderBeforeAdd(42L);
        order.verify(integrationService).addItemsToCart(sessionKey, request);
        order.verify(paymentObservationService).startObservation(42L, List.of(101L));
    }

    @Test
    void twosomeLoginWaitsForTheCartLock() {
        TwosomeLoginRequest savedAccount = new TwosomeLoginRequest("context", null, null, "123456");
        TwosomeLoginRequest typedAccount = new TwosomeLoginRequest("context", "id", "pw", "123456");
        Member member = new Member();
        member.setId(42L);
        when(repAuthService.resolveByToken("token")).thenReturn(member);
        when(repAuthService.requireTwosomeCredentials("token"))
                .thenReturn(new RepAuthService.TwosomeCredentials(42L, "id", "pw"));
        when(lockService.tryWithLock(org.mockito.ArgumentMatchers.eq("twosome:payment-observer:lock:rep:42"),
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.any(),
                org.mockito.ArgumentMatchers.any())).thenReturn(java.util.Optional.empty()); // 담는 중

        for (TwosomeLoginRequest request : List.of(savedAccount, typedAccount)) {
            assertThatThrownBy(() -> controller.loginTwosome("token", request)).isInstanceOf(TwosomeStoreException.class);
        }

        verify(integrationService, never()).loginForRep(anyLong(), org.mockito.ArgumentMatchers.any());
    }

    private static TwosomeCartItemRequest item(Long orderId) {
        TwosomeCartItemRequest item = new TwosomeCartItemRequest();
        item.setOrderId(orderId);
        return item;
    }

    @Test
    void inactiveRepresentativeCannotReceiveCartItems() {
        Member member = new Member();
        member.setId(42L);
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(42L);
        when(repAuthService.requireActiveMember(42L)).thenReturn(member);
        when(integrationService.getSessionStatus(sessionKey))
                .thenReturn(new TwosomeSessionResponse("EXPIRED", "테스트점", null, 0L, null));
        TwosomeCartAddRequest request = new TwosomeCartAddRequest();
        request.setTargetRepMemberId(42L);

        assertThatThrownBy(() -> controller.addToCart(null, request))
                .isInstanceOf(AuthException.class)
                .extracting("errorCode").isEqualTo("TARGET_REP_SESSION_REQUIRED");
        verify(integrationService, never()).addItemsToCart(sessionKey, request);
    }

    @Test
    void orderHistoryRefreshUsesOnlyPinAuthenticatedOwner() {
        Member member = new Member();
        member.setId(42L);
        String sessionKey = TwosomeStoreIntegrationService.repSessionKey(42L);
        when(repAuthService.resolveByToken("pin-token")).thenReturn(member);
        when(integrationService.getSessionStatus(sessionKey))
                .thenReturn(new TwosomeSessionResponse("ACTIVE", "테스트점", null, 20L, null));

        controller.refreshOrders("pin-token");

        verify(paymentObservationService).refresh(42L);
        verify(repAuthService, never()).requireActiveMember(anyLong());
    }
}
