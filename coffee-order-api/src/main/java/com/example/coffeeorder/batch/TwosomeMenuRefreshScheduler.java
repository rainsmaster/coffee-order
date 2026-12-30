package com.example.coffeeorder.batch;

import com.example.coffeeorder.service.DistributedLockService;
import com.example.coffeeorder.service.TwosomeStoreIntegrationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.time.LocalDate;

/**
 * 매장 기준 메뉴 새로고침 배치.
 *
 * 매장 영업시간(07:30~20:50)에 1시간마다 관리자 세션으로 매장 메뉴 목록을 조회해
 * twosome_menu를 갱신하고 diff 리포트를 남긴다. 저장해 둔 메뉴 옵션은 평일 아침마다 일부씩 다시 읽는다.
 * DistributedLockService의 twosome:sync:lock으로 중복 실행을 방지한다.
 *
 * twosome.menu-refresh.enabled=true 일 때만 등록된다 (기본 true).
 */
@Slf4j
@Component
@RequiredArgsConstructor
@ConditionalOnProperty(prefix = "twosome.menu-refresh", name = "enabled", havingValue = "true")
public class TwosomeMenuRefreshScheduler {

    private final TwosomeStoreIntegrationService integrationService;
    private final DistributedLockService lockService;

    @org.springframework.beans.factory.annotation.Value("${twosome.menu-refresh.prewarm-limit:10}")
    private int prewarmLimit;

    @Scheduled(cron = "${twosome.menu-refresh.cron}", zone = "Asia/Seoul")
    public void refreshStoreMenus() {
        log.info("=== Twosome Store Menu Refresh Job Started ===");
        if (!lockService.tryAcquireSyncLock()) {
            log.warn("=== Twosome Store Menu Refresh Skipped (another sync in progress) ===");
            return;
        }
        try {
            int savedCount = integrationService.refreshStoreMenus(false);
            int prewarmedCount = integrationService.prewarmMenuOptions(prewarmLimit);
            log.info("=== Twosome Store Menu Refresh Completed. saved={}, prewarmed={} ===", savedCount, prewarmedCount);
        } catch (Exception e) {
            log.error("=== Twosome Store Menu Refresh Failed ===", e);
        } finally {
            lockService.releaseSyncLock();
        }
    }

    /** 개점(07:30) 뒤, 07:40 메뉴 갱신이 끝난 다음에 읽는다. */
    @Scheduled(cron = "0 50 7 * * MON-FRI", zone = "Asia/Seoul")
    public void refreshMenuOptions() {
        if (!lockService.tryAcquireSyncLock()) {
            log.warn("=== Twosome Menu Option Refresh Skipped (another sync in progress) ===");
            return;
        }
        try {
            int changedCount = integrationService.refreshMenuOptions(LocalDate.now().getDayOfWeek());
            log.info("=== Twosome Menu Option Refresh Completed. changed={} ===", changedCount);
        } catch (Exception e) {
            log.error("=== Twosome Menu Option Refresh Failed ===", e);
        } finally {
            lockService.releaseSyncLock();
        }
    }
}
