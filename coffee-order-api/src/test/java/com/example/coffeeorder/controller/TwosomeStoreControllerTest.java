package com.example.coffeeorder.controller;

import com.example.coffeeorder.exception.AuthException;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.exception.TwosomeStoreSessionExpiredException;
import com.example.coffeeorder.service.AdminAuthService;
import com.example.coffeeorder.service.DistributedLockService;
import com.example.coffeeorder.service.TwosomeAutoReloginService;
import com.example.coffeeorder.service.TwosomeStoreIntegrationService;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TwosomeStoreControllerTest {

    @Mock
    private TwosomeStoreIntegrationService integrationService;
    @Mock
    private AdminAuthService adminAuthService;
    @Mock
    private DistributedLockService lockService;
    @Mock
    private TwosomeAutoReloginService autoReloginService;
    @InjectMocks
    private TwosomeStoreController controller;

    @Test
    void sharedAccountActionsRequireTheAdminToken() {
        doThrow(new AuthException("관리자 로그인이 필요합니다.")).when(adminAuthService).requireToken(null);

        for (ThrowingCallable action : List.<ThrowingCallable>of(
                () -> controller.issueCaptcha(null), () -> controller.login(null, null),
                () -> controller.autoLogin(null), () -> controller.logout(null), () -> controller.refreshMenus(null))) {
            assertThatThrownBy(action).isInstanceOf(AuthException.class);
        }

        verifyNoInteractions(integrationService, autoReloginService, lockService);
    }

    @Test
    void menuRefreshIsRejectedWhileAnotherRefreshIsRunning() {
        when(lockService.tryAcquireSyncLock()).thenReturn(false);

        assertThatThrownBy(() -> controller.refreshMenus("admin-token"))
                .isInstanceOf(TwosomeStoreException.class)
                .hasMessageContaining("이미 진행 중");

        verify(integrationService, never()).refreshStoreMenus(anyBoolean());
        verify(lockService, never()).releaseSyncLock();
    }

    @Test
    void storeInfoFailuresAreNotCached() {
        assertThat(controller.handleSessionExpired(new TwosomeStoreSessionExpiredException("만료"))
                .getHeaders().getCacheControl()).isEqualTo("no-store");
        assertThat(controller.handleStoreError(new TwosomeStoreException("오류"))
                .getHeaders().getCacheControl()).isEqualTo("no-store");
    }
}
