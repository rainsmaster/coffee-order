package com.example.coffeeorder.service;

import com.example.coffeeorder.client.TwosomeStoreApiClient;
import com.example.coffeeorder.client.TwosomeStoreSessionContext;
import com.example.coffeeorder.dto.TwosomeCaptchaResponse;
import com.example.coffeeorder.dto.TwosomeCartAddRequest;
import com.example.coffeeorder.dto.TwosomeCartAddResponse;
import com.example.coffeeorder.dto.TwosomeCartItemRequest;
import com.example.coffeeorder.dto.TwosomeCartItemResponse;
import com.example.coffeeorder.dto.TwosomeCartItemResult;
import com.example.coffeeorder.dto.TwosomeCartQtyAdjustRequest;
import com.example.coffeeorder.dto.TwosomeLoginRequest;
import com.example.coffeeorder.dto.TwosomeLoginResponse;
import com.example.coffeeorder.dto.TwosomeMenuOptionsResponse;
import com.example.coffeeorder.dto.TwosomeMenuResponse.TwosomeMenuItem;
import com.example.coffeeorder.dto.TwosomeSessionResponse;
import com.example.coffeeorder.dto.TwosomeStoreInfoResponse;
import com.example.coffeeorder.dto.TwosomeVariantResolveRequest;
import com.example.coffeeorder.dto.TwosomeVariantResolveResponse;
import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.exception.TwosomeStoreSessionExpiredException;
import com.example.coffeeorder.repository.TwosomeMenuRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.annotation.PostConstruct;
import lombok.Getter;
import lombok.RequiredArgsConstructor;
import lombok.Setter;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 투썸 연동 세션 관리 및 오케스트레이션 서비스.
 *
 * 세션은 memberId 기반 다중 세션으로 관리한다.
 * - 관리자 세션: 고정 key "active" (Redis 영속화로 재시작 복구, 메뉴 배치/자동재로그인/keep-alive 사용)
 * - 대표 세션: key "rep:{memberId}" (대표 개인 투썸 계정 로그인, Redis 영속화/자동재로그인/keep-alive 사용)
 * - 캡차 발급 시 만든 pending 컨텍스트: UUID key, 5분 만료
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TwosomeStoreIntegrationService {

    private final TwosomeStoreApiClient twosomeStoreApiClient;
    private final TwosomeMenuRepository twosomeMenuRepository;
    private final com.example.coffeeorder.repository.OrderRepository orderRepository;
    private final ObjectMapper objectMapper;
    private final TwosomeSessionRedisStore sessionRedisStore;
    private final TwosomeHealthService healthService;
    private final TwosomeAutoReloginGuard autoReloginGuard;
    private final org.springframework.data.redis.core.StringRedisTemplate stringRedisTemplate;
    private final org.springframework.beans.factory.ObjectProvider<TwosomeMenuOptionService> twosomeMenuOptionServiceProvider;
    private final TwosomeMenuImageService twosomeMenuImageService;

    // 매장 정보 상수 (CJENM커머스부문점)
    private static final String STORE_CD = "1102115";
    private static final double STORE_LAT = 37.46898099524646;
    private static final double STORE_LONGI = 126.9873731107454;
    private static final String BRND_CD = "39";

    private static final Duration SESSION_IDLE_TIMEOUT = Duration.ofMinutes(30);
    private static final Duration PENDING_TIMEOUT = Duration.ofMinutes(5);
    private static final long CART_ADD_INTERVAL_MS = 300;

    private static final String ACTIVE_KEY = "active";
    /** 투썸 세션에 매장이 바인딩되지 않았을 때 상세 페이지가 돌려주는 스크립트 알림 문구 */
    private static final String NO_STORE_ALERT = "주문가능한 매장이 없습니다";
    private static final String REP_KEY_PREFIX = "rep:";
    private static final String CAPTCHA_DATA_URI_PREFIX = "data:image/png;base64,";

    private enum SessionStatus {
        NONE, ACTIVE, EXPIRED
    }

    /** 컨텍스트 ID -> 세션 레코드 (pending 컨텍스트 + active 세션 공용, active는 memberId 기반 key) */
    private final Map<String, StoreSession> sessionStore = new ConcurrentHashMap<>();

    /** 세션 상태 전이 동시 실행 방지 */
    private final Object sessionLock = new Object();

    // ==================== 시작 시 Redis 세션 복구 ====================

    @PostConstruct
    void restoreSessionFromRedis() {
        Map<String, TwosomeSessionRedisStore.StoredSession> storedSessions = sessionRedisStore.loadAll();
        if (storedSessions.isEmpty()) {
            log.info("No stored twosome sessions in redis");
            return;
        }

        for (Map.Entry<String, TwosomeSessionRedisStore.StoredSession> entry : storedSessions.entrySet()) {
            String sessionKey = entry.getKey();
            TwosomeSessionRedisStore.StoredSession stored = entry.getValue();
            StoreSession session = new StoreSession(new TwosomeStoreSessionContext());
            session.getContext().getCookieJar().putAll(stored.cookieJar());
            session.setStoreNm(stored.storeNm());
            session.setLoggedInAt(stored.loggedInAt());
            session.promoteToActive(sessionKey, stored.loginId());
            session.markAsRestored();
            synchronized (sessionLock) {
                sessionStore.put(sessionKey, session);
            }

            log.info("Restored twosome session from redis (key={}, storeNm={}, loggedInAt={})",
                    sessionKey, stored.storeNm(), stored.loggedInAt());
        }
    }

    /** 복구한 연동이 살아 있는지 확인한다. 투썸 응답이 느려도 앱이 먼저 뜨도록 기동이 끝난 뒤에 한다. */
    @EventListener(ApplicationReadyEvent.class)
    public void rebindRestoredSessions() {
        sessionStore.forEach((sessionKey, session) -> {
            if (!"RESTORED".equals(session.getSource())) {
                return;
            }
            try {
                String storeNm = setStoreInfo(session);
                healthService.record(TwosomeHealthEventType.SESSION_RESTORED, true,
                        "key=" + sessionKey + ", storeNm=" + storeNm);
                log.info("Re-bound twosome store on session restore (key={}): {}", sessionKey, storeNm);
            } catch (TwosomeStoreSessionExpiredException e) {
                expire(sessionKey, session);
            } catch (Exception e) {
                log.warn("Failed to re-bind store on session restore (key={}): {}", sessionKey, e.getMessage());
            }
        });
    }

    // ==================== 캡차 / 로그인 ====================

    /**
     * 캡차 발급: 새 세션 컨텍스트를 pending으로 보관하고 캡차 이미지를 반환한다.
     * 관리자/대표 로그인 공통 (로그인 시 승격 대상 key만 다름)
     */
    public TwosomeCaptchaResponse issueCaptcha() {
        String contextId = UUID.randomUUID().toString();
        StoreSession session = new StoreSession(new TwosomeStoreSessionContext(), true);

        synchronized (sessionLock) {
            purgeExpiredPendingSessions();
            sessionStore.put(contextId, session);
        }

        byte[] image = twosomeStoreApiClient.fetchCaptchaImage(session.getContext());
        String imageBase64 = CAPTCHA_DATA_URI_PREFIX + Base64.getEncoder().encodeToString(image);
        log.info("Issued twosome captcha context: {}", contextId);
        return new TwosomeCaptchaResponse(contextId, imageBase64);
    }

    /**
     * 로그인: pending 컨텍스트로 로그인 처리 후 성공 시 ACTIVE 세션으로 승격한다.
     */
    public TwosomeLoginResponse login(TwosomeLoginRequest request) {
        return doLogin(ACTIVE_KEY, request);
    }

    /**
     * 대표 로그인: 성공 시 해당 대표의 개인 세션("rep:{memberId}")으로 승격한다.
     */
    public TwosomeLoginResponse loginForRep(Long memberId, TwosomeLoginRequest request) {
        return doLogin(repKey(memberId), request);
    }

    private TwosomeLoginResponse doLogin(String sessionKey, TwosomeLoginRequest request) {
        StoreSession session;
        synchronized (sessionLock) {
            session = sessionStore.get(request.getContextId());
            if (session == null || !session.isPending() || session.isPendingExpired()) {
                return new TwosomeLoginResponse("FAILED", "캡차가 만료되었습니다. 캡차를 새로 발급받아주세요.", null);
            }
        }

        try {
            twosomeStoreApiClient.login(session.getContext(),
                    request.getLoginId(), request.getLoginPwd(), request.getAnswerCd());
        } catch (TwosomeStoreException e) {
            log.warn("Twosome login failed: rstCd={}, message={}", e.getRstCd(), e.getMessage());
            String failureCode = e.getRstCd();
            String message = e.getMessage();
            boolean transientFailure = message != null && (message.contains("네트워크 오류")
                    || message.contains("호출이 중단") || message.contains("HTTP 429")
                    || message.contains("HTTP 5") || message.contains("해석하지 못했습니다"));
            if (failureCode == null && !transientFailure) {
                failureCode = "LOGIN_ERROR";
            }
            return new TwosomeLoginResponse("FAILED", message, failureCode);
        }

        // 로그인 성공: 같은 key의 기존 세션 정리 후 승격 (다른 대표 세션은 유지)
        synchronized (sessionLock) {
            sessionStore.remove(sessionKey);
            sessionStore.remove(request.getContextId());
            session.promoteToActive(sessionKey, request.getLoginId());
            sessionStore.put(sessionKey, session);
        }
        autoReloginGuard.clear(sessionKey);

        try {
            String storeNm = setStoreInfo(session);
            session.setStoreNm(storeNm);
        } catch (TwosomeStoreException e) {
            log.warn("Failed to set store info after login (ignored): {}", e.getMessage());
            persistSession(session);
        }

        log.info("Twosome session activated (key={}, storeNm={})", sessionKey, session.getStoreNm());
        return new TwosomeLoginResponse("SUCCESS",
                "로그인되었습니다. 새 로그인으로 인해 투썸하트 앱이 로그아웃될 수 있으니, 필요하면 앱에서 다시 로그인해주세요.",
                "000");
    }

    // ==================== 세션 상태 / 로그아웃 ====================

    public TwosomeSessionResponse getSessionStatus() {
        return getSessionStatus(ACTIVE_KEY);
    }

    /**
     * 지정 key 세션 상태 조회 (관리자 "active" / 대표 "rep:{memberId}")
     */
    public TwosomeSessionResponse getSessionStatus(String sessionKey) {
        StoreSession session = sessionStore.get(sessionKey);
        if (session == null || session.isPending()) {
            return new TwosomeSessionResponse("NONE", null, null, null, null);
        }

        synchronized (sessionLock) {
            if (session.getStatus() == SessionStatus.EXPIRED || session.isIdleExpired()) {
                session.setStatus(SessionStatus.EXPIRED);
                return new TwosomeSessionResponse("EXPIRED", session.getStoreNm(),
                        session.getLastUsedAt(), 0L, session.getSource());
            }
            return new TwosomeSessionResponse("ACTIVE", session.getStoreNm(),
                    session.getLastUsedAt(), session.getRemainingMinutes(), session.getSource());
        }
    }

    public void logout() {
        logout(ACTIVE_KEY);
    }

    public void logout(String sessionKey) {
        StoreSession session;
        synchronized (sessionLock) {
            session = sessionStore.remove(sessionKey);
        }
        sessionRedisStore.delete(sessionKey);
        if (session != null) {
            twosomeStoreApiClient.logout(session.getContext());
        }
        log.info("Twosome session logged out (key={})", sessionKey);
    }

    public boolean keepAliveSession() {
        return keepAliveSessionByKey(ACTIVE_KEY);
    }

    public boolean keepAliveRepSession(Long memberId) {
        return keepAliveSessionByKey(repKey(memberId));
    }

    private boolean keepAliveSessionByKey(String sessionKey) {
        StoreSession session = sessionStore.get(sessionKey);
        if (session == null) {
            return false;
        }
        synchronized (sessionLock) {
            if (session.getStatus() == SessionStatus.EXPIRED || session.isIdleExpired()) {
                expire(sessionKey, session);
                throw new TwosomeStoreSessionExpiredException(
                        "투썸 세션이 만료되었습니다. 다시 로그인해주세요.");
            }
        }
        try {
            setStoreInfo(session);
            log.debug("Twosome keep-alive touched session (key={})", sessionKey);
            return true;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    public List<Long> getRepSessionMemberIds() {
        return sessionStore.entrySet().stream()
                .filter(entry -> entry.getKey().startsWith(REP_KEY_PREFIX))
                .filter(entry -> !entry.getValue().isPending())
                .map(entry -> Long.valueOf(entry.getKey().substring(REP_KEY_PREFIX.length())))
                .sorted()
                .toList();
    }

    // ==================== 메뉴 새로고침 ====================

    /** 메뉴 리프레시 diff 리포트 Redis 키 (TTL 48시간, 관리자 페이지 표시용) */
    public static final String MENU_REFRESH_DIFF_KEY = "twosome:menu-refresh:diff";
    private static final java.time.Duration MENU_REFRESH_DIFF_TTL = java.time.Duration.ofHours(48);

    /**
     * ACTIVE 세션으로 매장 메뉴를 조회해 twosome_menu 테이블을 upsert하고,
     * 직전 데이터와의 diff(신규/가격변동/목록 사라짐/품절)를 리포트한다.
     *
     * @param allowMassRemoval 판매 중인 메뉴가 절반 넘게 사라져도 반영할지 여부. 자동 갱신은 투썸이
     *                         목록을 일부만 준 것으로 보고 중단한다
     * @return 저장된 메뉴 수
     */
    public int refreshStoreMenus(boolean allowMassRemoval) {
        try {
            StoreSession session = requireActiveSession();

            List<TwosomeMenuItem> items;
            try {
                String storeNm = setStoreInfo(session);
                session.setStoreNm(storeNm);
                items = twosomeStoreApiClient.fetchStoreMenus(session.getContext(), STORE_CD)
                        .getFetchResultListSet();
            } catch (TwosomeStoreSessionExpiredException e) {
                expire(ACTIVE_KEY, session);
                throw e;
            }

            if (items == null || items.isEmpty()) {
                throw new TwosomeStoreException("매장 메뉴를 가져오지 못했습니다.");
            }

            // upsert는 삭제 행까지 조회해 재판매 메뉴를 복구하고, 정리 대상은 현재 활성 행만 비교한다.
            Map<String, TwosomeMenu> beforeByMenuCd = new HashMap<>();
            Map<String, Integer> pricesBefore = new HashMap<>(); // 아래 upsert가 같은 객체의 가격을 바꾸므로 먼저 옮겨 둔다
            for (TwosomeMenu menu : twosomeMenuRepository.findAll()) {
                beforeByMenuCd.put(menuKey(menu.getMenuCd(), menu.getMidCd()), menu);
                pricesBefore.put(menuKey(menu.getMenuCd(), menu.getMidCd()), menu.getSaleAmt());
            }
            Map<String, TwosomeMenu> activeBeforeByMenuCd = new HashMap<>();
            for (TwosomeMenu menu : twosomeMenuRepository.findByDelYnOrderByMidNmAscSortOrdAsc("N")) {
                activeBeforeByMenuCd.put(menuKey(menu.getMenuCd(), menu.getMidCd()), menu);
            }
            Set<String> fetchedCds = new HashSet<>();
            for (TwosomeMenuItem item : items) {
                if (item.getMenuCd() != null && !item.getMenuCd().isBlank()) {
                    fetchedCds.add(menuKey(item.getMenuCd(), item.getMidCd()));
                }
            }
            long missingCount = activeBeforeByMenuCd.keySet().stream()
                    .filter(key -> !fetchedCds.contains(key)).count();
            if (!allowMassRemoval && missingCount * 2 > activeBeforeByMenuCd.size()) {
                throw new TwosomeStoreException(String.format(
                        "판매 중인 메뉴 %d건 중 %d건이 투썸 목록에 없어 갱신을 중단했습니다. 실제로 바뀐 것이면 관리자 화면에서 직접 새로고침해주세요.",
                        activeBeforeByMenuCd.size(), missingCount));
            }

            List<TwosomeMenu> savedMenus = upsertStoreMenus(items, beforeByMenuCd);
            int savedCount = savedMenus.size();
            int synchronizedImageCount = twosomeMenuImageService.synchronizeMenus(savedMenus);
            twosomeMenuOptionServiceProvider.getObject().clearCustomOptionsCache();
            touchAndPersist(session);

            // 현재 매장 목록에 없는 메뉴는 주문 화면에서 제외한다.
            // 이력이 있으면 시즌종료로만 구분하고 DB 레코드는 남겨 과거 주문을 보존한다.
            List<TwosomeMenu> toClean = new ArrayList<>();
            List<String> cleaned = new ArrayList<>();
            List<String> seasonEnded = new ArrayList<>();
            for (TwosomeMenu prev : activeBeforeByMenuCd.values()) {
                if (fetchedCds.contains(menuKey(prev.getMenuCd(), prev.getMidCd()))) {
                    continue;
                }
                if (orderRepository.existsByTwosomeMenuId(prev.getId())) {
                    seasonEnded.add(prev.getMenuCd() + " " + prev.getMenuNm());
                } else {
                    cleaned.add(prev.getMenuCd() + " " + prev.getMenuNm());
                }
                prev.setDelYn("Y");
                toClean.add(prev);
            }
            if (!toClean.isEmpty()) {
                twosomeMenuRepository.saveAll(toClean);
            }

            ObjectNode diff = buildMenuRefreshDiff(pricesBefore, items, savedCount, cleaned, seasonEnded);
            saveMenuRefreshDiff(diff);

            healthService.record(TwosomeHealthEventType.MENU_SYNC_SUCCESS, true, diffSummary(diff));
            log.info("Refreshed twosome store menus: {} items, images={} | {}",
                    savedCount, synchronizedImageCount, diffSummary(diff));
            return savedCount;
        } catch (TwosomeStoreException e) {
            healthService.record(TwosomeHealthEventType.MENU_SYNC_FAIL, false, e.getMessage());
            throw e;
        }
    }

    public int prewarmMenuOptions(int limit) {
        if (limit <= 0) {
            return 0;
        }
        requireActiveSession();
        List<TwosomeMenu> candidates = twosomeMenuRepository.findStoreMenus().stream()
                .filter(menu -> menu.getOptionData() == null || menu.getOptionData().isBlank())
                .sorted(java.util.Comparator.comparing(menu -> menu.getMenuNm() == null || !menu.getMenuNm().contains("아메리카")))
                .limit(limit)
                .toList();
        int prewarmed = 0;
        for (TwosomeMenu menu : candidates) {
            try {
                if (twosomeMenuOptionServiceProvider.getObject()
                        .getMenuOptions(ACTIVE_KEY, menu.getMenuCd(), menu.getMidCd()).isParsed()) {
                    prewarmed++;
                }
            } catch (Exception e) {
                log.warn("Failed to prewarm menu options (menuCd={}): {}", menu.getMenuCd(), e.getMessage());
            }
        }
        return prewarmed;
    }

    /**
     * 저장된 메뉴 옵션을 평일마다 5분의 1씩 다시 읽는다. 그날 읽지 못한 메뉴는 다음 주 같은 요일에 다시 읽는다.
     * 매장이 쉬는 날에는 상세 화면을 읽지 못할 수 있어 주말은 뺀다.
     *
     * @return 옵션이 바뀐 메뉴 수
     */
    public int refreshMenuOptions(DayOfWeek weekday) {
        int changed = 0;
        int failed = 0;
        int failedInRow = 0;
        try {
            requireActiveSession();
            for (TwosomeMenu menu : twosomeMenuRepository.findStoreMenus()) {
                if (menu.getId() % 5 != weekday.getValue() % 5
                        || menu.getOptionData() == null || menu.getOptionData().isBlank()) {
                    continue;
                }
                try {
                    if (twosomeMenuOptionServiceProvider.getObject().refreshMenuOptions(ACTIVE_KEY, menu)) {
                        changed++;
                    }
                    failedInRow = 0;
                } catch (Exception e) {
                    failed++;
                    log.warn("Failed to refresh menu options (menuCd={}): {}", menu.getMenuCd(), e.getMessage());
                    // 세션 만료, 투썸 장애, 화면 구조 변경이면 남은 메뉴도 읽지 못한다. 투썸이 옵션을 모두 없앤 메뉴가 이어져도 멈춘다
                    if (++failedInRow == 3) {
                        throw new TwosomeStoreException("메뉴 옵션을 연달아 읽지 못해 중단했습니다. " + e.getMessage(), e);
                    }
                }
            }
        } catch (TwosomeStoreException e) {
            healthService.record(TwosomeHealthEventType.MENU_OPTION_SYNC_FAIL, false, e.getMessage());
            throw e;
        }
        healthService.record(TwosomeHealthEventType.MENU_OPTION_SYNC_SUCCESS, true,
                "변경 " + changed + "건, 읽지 못함 " + failed + "건");
        return changed;
    }

    /** 최근 메뉴 리프레시 diff 리포트 조회 (없으면 null) */
    public String getMenuRefreshDiff() {
        try {
            return stringRedisTemplate.opsForValue().get(MENU_REFRESH_DIFF_KEY);
        } catch (Exception e) {
            log.warn("Failed to load menu refresh diff (ignored): {}", e.getMessage());
            return null;
        }
    }

    private void saveMenuRefreshDiff(ObjectNode diff) {
        try {
            stringRedisTemplate.opsForValue().set(MENU_REFRESH_DIFF_KEY, diff.toString(), MENU_REFRESH_DIFF_TTL);
        } catch (Exception e) {
            log.warn("Failed to save menu refresh diff (ignored): {}", e.getMessage());
        }
    }

    /** diff JSON에서 헬스 이벤트용 한 줄 요약 */
    private static String diffSummary(ObjectNode diff) {
        return "저장 " + diff.path("savedCount").asInt() + "건 | 신규 " + diff.path("addedCount").asInt()
                + ", 가격변동 " + diff.path("priceChangedCount").asInt()
                + ", 정리 " + diff.path("cleanedCount").asInt()
                + ", 시즌종료(이력보존) " + diff.path("seasonEndedCount").asInt()
                + ", 품절 " + diff.path("soldOutCount").asInt();
    }

    private ObjectNode buildMenuRefreshDiff(Map<String, Integer> before, List<TwosomeMenuItem> items,
                                            int savedCount, List<String> cleaned, List<String> seasonEnded) {
        ObjectNode diff = objectMapper.createObjectNode();
        diff.put("executedAt", LocalDateTime.now().toString());
        diff.put("success", true);
        diff.put("savedCount", savedCount);

        Set<String> fetched = new HashSet<>();
        ArrayNode added = objectMapper.createArrayNode();
        ArrayNode priceChanged = objectMapper.createArrayNode();
        ArrayNode soldOut = objectMapper.createArrayNode();
        int soldOutCount = 0;

        for (TwosomeMenuItem item : items) {
            if (item.getMenuCd() == null || item.getMenuCd().isBlank()
                    || !fetched.add(menuKey(item.getMenuCd(), item.getMidCd()))) {
                continue;
            }
            Integer newPrice = parseSaleAmt(item.getSaleAmt());
            Integer oldPrice = before.get(menuKey(item.getMenuCd(), item.getMidCd()));
            if (!before.containsKey(menuKey(item.getMenuCd(), item.getMidCd()))) {
                added.add(item.getMenuCd() + " " + item.getMenuNm());
            } else if (!java.util.Objects.equals(oldPrice, newPrice)) {
                ObjectNode change = objectMapper.createObjectNode();
                change.put("menuCd", item.getMenuCd());
                change.put("menuNm", item.getMenuNm());
                change.put("oldPrice", oldPrice != null ? oldPrice : -1);
                change.put("newPrice", newPrice != null ? newPrice : -1);
                priceChanged.add(change);
            }
            // 품절(판매가능수량 0) — 반영 컬럼은 saleAmt/salesPsblQty로 저장하고 명세는 리포트에 포함
            if (item.getSalesPsblQty() != null && item.getSalesPsblQty() == 0) {
                soldOutCount++;
                soldOut.add(item.getMenuCd() + " " + item.getMenuNm());
            }
        }

        ArrayNode cleanedArr = objectMapper.createArrayNode();
        cleaned.forEach(cleanedArr::add);
        ArrayNode seasonArr = objectMapper.createArrayNode();
        seasonEnded.forEach(seasonArr::add);

        diff.put("addedCount", added.size());
        diff.set("added", added);
        diff.put("priceChangedCount", priceChanged.size());
        diff.set("priceChanged", priceChanged);
        diff.put("cleanedCount", cleanedArr.size());
        diff.set("cleaned", cleanedArr);
        diff.put("seasonEndedCount", seasonArr.size());
        diff.set("seasonEnded", seasonArr);
        diff.put("soldOutCount", soldOutCount);
        diff.set("soldOut", soldOut);
        return diff;
    }

    /** SALE_AMT 파싱: "6,300" → 6300. 빈값/0(가격 미산정) → null */
    private static Integer parseSaleAmt(String saleAmt) {
        if (saleAmt == null || saleAmt.isBlank()) {
            return null;
        }
        try {
            int parsed = Integer.parseInt(saleAmt.replace(",", "").trim());
            return parsed > 0 ? parsed : null;
        } catch (NumberFormatException e) {
            return null;
        }
    }

    // ==================== 장바구니 일괄 담기 ====================

    /**
     * 지정 세션으로 항목별 순차 장바구니 담기 (항목당 0.3초 간격)
     */
    public TwosomeCartAddResponse addItemsToCart(String sessionKey, TwosomeCartAddRequest request) {
        try {
            TwosomeCartAddResponse response = doAddItemsToCart(sessionKey, request);
            boolean success = response.getFailed() == 0;
            healthService.record(success ? TwosomeHealthEventType.CART_ADD_SUCCESS : TwosomeHealthEventType.CART_ADD_FAIL,
                    success,
                    "[" + ownerLabel(sessionKey) + "] 전체 " + response.getTotal()
                            + "건 중 성공 " + response.getSuccess() + "건, 실패 " + response.getFailed() + "건");
            return response;
        } catch (TwosomeStoreException e) {
            healthService.record(TwosomeHealthEventType.CART_ADD_FAIL, false,
                    "[" + ownerLabel(sessionKey) + "] " + e.getMessage());
            throw e;
        }
    }

    private TwosomeCartAddResponse doAddItemsToCart(String sessionKey, TwosomeCartAddRequest request) {
        if (request.getItems() == null || request.getItems().isEmpty()) {
            throw new TwosomeStoreException("담을 항목이 없습니다.");
        }

        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        bindStore(sessionKey, session);

        List<TwosomeCartItemResult> results = new ArrayList<>();
        int successCount = 0;

        List<TwosomeCartItemRequest> items = request.getItems();
        for (int i = 0; i < items.size(); i++) {
            TwosomeCartItemRequest item = items.get(i);
            String menuNm = null;

            try {
                TwosomeMenu menu = findMenu(item.getMenuCd(), item.getMidCd());
                menuNm = (menu != null) ? menu.getMenuNm() : null;
                String orderCustom = requireAddableOrder(sessionKey, item, menu);
                String orderVariantMenuCd = item.getVariantMenuCd();
                validateCartItem(sessionKey, item, menu);
                List<TwosomeCartItemResponse> beforeCart = getCartItems(sessionKey);
                String cartInfoJson = buildCartInfoJson(item, menu);
                TwosomeStoreApiClient.CartAddResult cartResult;
                try {
                    cartResult = twosomeStoreApiClient.addToCart(session.getContext(), cartInfoJson);
                } catch (TwosomeStoreSessionExpiredException e) {
                    throw e;
                } catch (TwosomeStoreException e) {
                    // 응답만 못 받고 담겼을 수 있다. 그대로 다시 담으면 두 잔이 된다
                    throw new TwosomeStoreException(
                            e.getMessage() + " 담겼을 수 있으니 실제 장바구니를 확인해주세요.", e);
                }

                if (cartResult.success()) {
                    TwosomeCartItemResponse zeroPriced = null;
                    String caution = null;
                    try {
                        zeroPriced = findNewZeroPricedItem(beforeCart, getCartItems(sessionKey), item);
                    } catch (TwosomeStoreException e) {
                        // 담기는 끝났다. 실패로 알리면 사용자가 다시 담으므로 0원 확인만 건너뛴다
                        log.warn("Cart check after add failed (sessionKey={}): {}", sessionKey, e.getMessage());
                        caution = "담았지만 가격을 확인하지 못했습니다. 실제 장바구니에서 가격을 확인해주세요.";
                    }
                    if (zeroPriced != null) {
                        boolean removed = twosomeStoreApiClient.deleteCartItem(
                                session.getContext(), zeroPriced.getCartNo(), zeroPriced.getCartDtlNo());
                        results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false,
                                removed
                                        ? "가격이 0원으로 확인되어 담은 항목을 자동 제거했습니다. 옵션을 다시 선택해주세요."
                                        : "가격이 0원으로 확인되었습니다. 투썸 장바구니에서 해당 항목을 직접 제거해주세요."));
                    } else if (item.getOrderId() != null && orderRepository.markReflected(item.getOrderId(), menu.getId(),
                            orderVariantMenuCd, joinOpts(item), orderCustom, item.getCartReflectedAt(),
                            item.getVariantMenuCd(), repMemberId(sessionKey), LocalDateTime.now()) == 0) {
                        results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false,
                                "담는 사이 주문이 바뀌거나 취소됐거나 다른 대표가 먼저 담았습니다. 실제 장바구니에서 이 항목을 빼주세요."));
                    } else {
                        successCount++;
                        results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), true, caution));
                    }
                } else {
                    String message = (cartResult.resultMsg() != null && !cartResult.resultMsg().isBlank())
                            ? cartResult.resultMsg()
                            : "장바구니 담기 실패 (resultCd=" + cartResult.resultCd() + ")";
                    results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false, message));
                }
            } catch (TwosomeStoreSessionExpiredException e) {
                expire(sessionKey, session);
                results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false, "세션이 만료되었습니다."));
                for (int j = i + 1; j < items.size(); j++) {
                    results.add(new TwosomeCartItemResult(null, items.get(j).getMenuCd(), false, "세션 만료로 건너뜀"));
                }
                break;
            } catch (TwosomeStoreException e) {
                results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false, e.getMessage()));
            } catch (RuntimeException e) {
                // 한 건의 DB 오류로 앞에서 담은 결과까지 잃지 않게 한다
                log.error("Cart add failed unexpectedly (sessionKey={}, menuCd={}, orderId={})",
                        sessionKey, item.getMenuCd(), item.getOrderId(), e);
                results.add(new TwosomeCartItemResult(menuNm, item.getMenuCd(), false,
                        "처리 중 오류가 났습니다. 다시 담기 전에 실제 장바구니를 확인해주세요."));
            }

            if (i < items.size() - 1) {
                sleepBetweenCartAdds();
            }
        }

        touchAndPersist(session);
        int failedCount = results.size() - successCount;
        return new TwosomeCartAddResponse(results.size(), successCount, failedCount, results);
    }

    // ==================== 장바구니 조회 / 수정 / 삭제 ====================

    /**
     * 지정 세션으로 투썸 장바구니 목록 조회.
     * 응답 필드명은 실측 불가로 복수 후보에서 추출한다 (MENU_CD/MENU_NM/CART_NO 등).
     */
    public List<TwosomeCartItemResponse> getCartItems(String sessionKey) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");

        JsonNode body;
        try {
            body = twosomeStoreApiClient.fetchCartList(session.getContext(), STORE_CD);
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
        touchAndPersist(session);

        JsonNode items = body.path("cartStoreMenuList");
        if (!items.isArray()) {
            throw new TwosomeStoreException("장바구니 목록 형식이 변경되어 현재 상태를 확인할 수 없습니다.");
        }
        List<TwosomeCartItemResponse> result = new ArrayList<>();
        for (JsonNode item : items) {
            result.add(parseCartItem(item));
        }
        return result;
    }

    /**
     * 옵션 그룹 의존성 조회 (menuOptListAjax 프록시, 읽기 전용).
     * 선택한 옵션 기준 미선택 그룹의 가능 선택지 배열을 반환한다.
     */
    public JsonNode getAvailableOptions(String sessionKey, String menuCd,
                                        List<String> opts, List<String> groupOptCds) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            JsonNode body = twosomeStoreApiClient.fetchAvailableOptions(
                    session.getContext(), menuCd, opts, groupOptCds);
            touchAndPersist(session);
            return body.path("fetchResultListSet");
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    /**
     * 장바구니 항목의 퍼스널 옵션(커스텀) 명세 조회 (읽기 전용)
     */
    public JsonNode getCartCustomList(String sessionKey, String cartNo, String cartDtlNo) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            JsonNode body = twosomeStoreApiClient.fetchMenuCustomList(
                    session.getContext(), cartNo, cartDtlNo);
            JsonNode list = body.isArray() ? body : body.path("fetchResultListSet");
            if (!list.isArray()) {
                throw new TwosomeStoreException("장바구니 퍼스널 옵션 형식이 변경되어 확인이 필요합니다.");
            }
            touchAndPersist(session);
            return list;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    /**
     * 지정 세션의 장바구니 항목 1건 삭제
     */
    public void removeCartItem(String sessionKey, String cartNo, String cartDtlNo) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            boolean deleted = twosomeStoreApiClient.deleteCartItem(session.getContext(), cartNo, cartDtlNo);
            if (!deleted) {
                throw new TwosomeStoreException("투썸 장바구니에서 지워지지 않았거나 결과를 확인하지 못했습니다.");
            }
            touchAndPersist(session);
            healthService.record(TwosomeHealthEventType.CART_ADD_SUCCESS, true,
                    "[" + ownerLabel(sessionKey) + "] 장바구니 항목 삭제 (cartNo=" + cartNo + ")");
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            healthService.record(TwosomeHealthEventType.CART_ADD_FAIL, false,
                    "[" + ownerLabel(sessionKey) + "] " + e.getMessage());
            throw e;
        } catch (TwosomeStoreException e) {
            healthService.record(TwosomeHealthEventType.CART_ADD_FAIL, false,
                    "[" + ownerLabel(sessionKey) + "] " + e.getMessage());
            throw e;
        }
    }

    /**
     * 지정 세션의 장바구니 전체 비우기. 항목당 0.3초 간격 순차 삭제.
     *
     * @return 삭제한 항목 수
     */
    public int clearCart(String sessionKey) {
        List<TwosomeCartItemResponse> items = getCartItems(sessionKey);
        int deleted = 0;
        for (int i = 0; i < items.size(); i++) {
            TwosomeCartItemResponse item = items.get(i);
            removeCartItem(sessionKey, item.getCartNo(), item.getCartDtlNo());
            deleted++;
            if (i < items.size() - 1) {
                sleepBetweenCartAdds();
            }
        }
        healthService.record(TwosomeHealthEventType.CART_ADD_SUCCESS, true,
                "[" + ownerLabel(sessionKey) + "] 장바구니 전체 비우기 (" + deleted + "건 삭제)");
        return deleted;
    }

    /**
     * 지정 세션의 장바구니 항목 수량 조정. 투썸에 수량 변경 API가 없으므로 삭제 + 재담기로 처리.
     * 메뉴 코드는 장바구니에 담긴 값을 그대로 쓰고, MID_CD가 없을 때만 로컬 메뉴에서 채운다.
     * 담긴 MENU_CD는 이미 변형 코드라 변형 코드를 다시 조회하면 실패한다.
     */
    public void adjustCartItemQty(String sessionKey, String cartNo, TwosomeCartQtyAdjustRequest request) {
        if (request.getQty() == null || request.getQty() < 1) {
            throw new TwosomeStoreException("수량은 1 이상이어야 합니다.");
        }
        TwosomeCartItemResponse item = getCartItems(sessionKey).stream()
                .filter(line -> cartNo.equals(line.getCartNo())
                        && line.getCartDtlNo() != null && line.getCartDtlNo().equals(request.getCartDtlNo()))
                .findFirst()
                .orElseThrow(() -> new TwosomeStoreException(
                        "그사이 장바구니가 바뀌어 항목을 찾지 못했습니다."));
        if (request.getExpectedQty() != null && request.getExpectedQty() != item.getQty()) {
            throw new TwosomeStoreException("그사이 장바구니 수량이 " + item.getQty()
                    + "개로 바뀌어 수량을 바꾸지 않았습니다. 지금 수량을 확인한 뒤 다시 눌러주세요.");
        }
        // 판매불가 항목은 삭제하면 다시 담을 수 없다 (화면의 판매불가 표시와 같은 기준)
        if ("Y".equals(item.getOrdStopYn()) || "N".equals(item.getOrdAbleYn())
                || (item.getNotSaleMsg() != null && !item.getNotSaleMsg().isBlank())) {
            throw new TwosomeStoreException("판매불가 상태의 메뉴라 수량을 바꾸지 않았습니다.");
        }
        if (item.getCstmCnt() > 0 && (request.getCstmInfo() == null || request.getCstmInfo().isEmpty())) {
            throw new TwosomeStoreException("퍼스널 옵션을 확인하지 못해 수량을 바꾸지 않았습니다.");
        }

        // 재담기 준비가 끝난 뒤에만 삭제한다 (삭제 실패 시 재담기하지 않음)
        String upMenuCd = item.getUpMenuCd() != null ? item.getUpMenuCd() : item.getMenuCd();
        TwosomeMenu menu = findMenu(upMenuCd, item.getMidCd());
        TwosomeCartItemRequest line = new TwosomeCartItemRequest(
                upMenuCd, upMenuCd, item.getMidCd(), request.getQty(), null, item.getMenuCd(), request.getCstmInfo(), null, null);
        String cartInfoJson = buildCartInfoJson(line, menu);
        line.setQty(item.getQty());
        String originalJson = buildCartInfoJson(line, menu);
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        bindStore(sessionKey, session);
        removeCartItem(sessionKey, cartNo, request.getCartDtlNo());

        // 여기부터 실패하면 이 줄이 통째로 빠졌을 수 있다
        String lost = "기존 " + item.getQty() + "개를 지운 뒤 다시 담지 못했습니다. ";
        try {
            TwosomeStoreApiClient.CartAddResult cartResult =
                    twosomeStoreApiClient.addToCart(session.getContext(), cartInfoJson);
            if (!cartResult.success()) {
                log.warn("Cart quantity change rejected (sessionKey={}, menuCd={}, qty={}, resultCd={}): {}", sessionKey,
                        item.getMenuCd(), request.getQty(), cartResult.resultCd(), cartResult.resultMsg());
                // 거절이 확실할 때만 원래 수량으로 되돌린다. 통신 오류는 담겼을 수 있어 다시 담지 않는다
                if (twosomeStoreApiClient.addToCart(session.getContext(), originalJson).success()) {
                    lost = "수량을 바꾸지 못해 원래 " + item.getQty() + "개로 되돌렸습니다. ";
                }
                String message = (cartResult.resultMsg() != null && !cartResult.resultMsg().isBlank())
                        ? cartResult.resultMsg()
                        : "수량 조정 재담기 실패 (resultCd=" + cartResult.resultCd() + ")";
                throw new TwosomeStoreException(message);
            }
            touchAndPersist(session);
            healthService.record(TwosomeHealthEventType.CART_ADD_SUCCESS, true,
                    "[" + ownerLabel(sessionKey) + "] 장바구니 수량 조정 (menuCd=" + item.getMenuCd()
                            + ", qty=" + request.getQty() + ")");
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            healthService.record(TwosomeHealthEventType.CART_ADD_FAIL, false,
                    "[" + ownerLabel(sessionKey) + "] " + lost + e.getMessage());
            throw new TwosomeStoreSessionExpiredException(lost + e.getMessage());
        } catch (TwosomeStoreException e) {
            healthService.record(TwosomeHealthEventType.CART_ADD_FAIL, false,
                    "[" + ownerLabel(sessionKey) + "] " + lost + e.getMessage());
            throw new TwosomeStoreException(lost + e.getMessage(), e);
        }
    }

    /**
     * 장바구니 목록 항목 파싱. 필드명 실측 불가로 복수 후보에서 추출한다.
     */
    private TwosomeCartItemResponse parseCartItem(JsonNode item) {
        TwosomeCartItemResponse response = new TwosomeCartItemResponse();
        response.setCartNo(firstText(item, "CART_NO", "cartNo"));
        response.setCartDtlNo(firstText(item, "CART_DTL_NO", "cartDtlNo"));
        response.setMenuCd(firstText(item, "MENU_CD", "menuCd"));
        response.setUpMenuCd(firstText(item, "UP_MENU_CD", "upMenuCd"));
        response.setMidCd(firstText(item, "MID_CD", "midCd"));
        response.setMenuNm(firstText(item, "MENU_NM", "MENU_NM1", "menuNm", "MENU_NM2"));
        response.setQty(firstInt(item, 0, "ORD_CNT", "CART_CNT", "ORD_QTY", "qty"));
        Integer price = firstPositiveInt(item, "FINAL_PRC", "SALE_PRC", "MENU_PRC", "PRC", "SALE_AMT", "price");
        response.setPrice(price != null ? price
                : firstInt(item, null, "FINAL_PRC", "SALE_PRC", "MENU_PRC", "PRC", "SALE_AMT", "price"));
        // 옵션 조합 (예: "010H,020R,040A,051E")
        response.setMenuOptVal(firstText(item, "MENU_OPT_VAL", "menuOptVal"));
        // 표시용 옵션 문자열 (예: "아이스 | 라지 | 블랙그라운드 | 일회용컵")
        response.setOptNm(firstText(item, "OPT_NM", "optNm"));
        response.setOrdAbleYn(firstText(item, "IS_ORD_ABLE_YN", "isOrdAbleYn", "ordAbleYn"));
        response.setOrdStopYn(firstText(item, "ORD_STOP_YN", "ordStopYn"));
        response.setNotSaleMsg(firstText(item, "NOT_SALE_MSG", "notSaleMsg"));
        response.setDepositAmt(firstInt(item, null, "DEPOSIT_AMT", "depositAmt"));
        response.setIndvCupYn(firstText(item, "INDVCUP_YN", "indvCupYn"));
        // 퍼스널 옵션(커스텀) 총계 — 0보다 크면 '퍼스널 옵션' 펼치기 노출
        response.setCstmAmt(firstInt(item, 0, "CSTM_AMT", "cstmAmt"));
        response.setCstmCnt(firstInt(item, 0, "CSTM_CNT", "cstmCnt"));
        return response;
    }

    private static String textOf(JsonNode node, String fieldName) {
        JsonNode value = node.get(fieldName);
        return (value != null && value.isTextual()) ? value.asText() : null;
    }

    private static String firstText(JsonNode node, String... fieldNames) {
        for (String fieldName : fieldNames) {
            JsonNode value = node.get(fieldName);
            if (value == null || value.isNull() || value.isContainerNode()) {
                continue;
            }
            if (!value.asText().isBlank()) {
                return value.asText();
            }
        }
        return null;
    }

    private static Integer firstInt(JsonNode node, Integer defaultValue, String... fieldNames) {
        for (String fieldName : fieldNames) {
            JsonNode value = node.get(fieldName);
            if (value != null && value.isNumber()) {
                return value.asInt();
            }
            if (value != null && value.isTextual()) {
                try {
                    return Integer.parseInt(value.asText().trim());
                } catch (NumberFormatException ignored) {
                    // 다음 후보 필드 시도
                }
            }
        }
        return defaultValue;
    }

    private static Integer firstPositiveInt(JsonNode node, String... fieldNames) {
        for (String fieldName : fieldNames) {
            Integer value = firstInt(node, null, fieldName);
            if (value != null && value > 0) {
                return value;
            }
        }
        return null;
    }

    // ==================== 메뉴 상세 옵션 / 변형 코드 ====================

    /**
     * 메뉴 상세 페이지 HTML 조회 (옵션 그룹 파싱용). 지정 세션 사용.
     */
    public String fetchMenuDetailHtml(String sessionKey, String menuCd, String midCd) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            String html = twosomeStoreApiClient.fetchMenuDetailHtml(session.getContext(), menuCd, midCd);
            if (html != null && html.contains(NO_STORE_ALERT)) {
                // 세션 쿠키는 유효한데 투썸 서버 측 매장 바인딩이 사라진 경우 (재시작/세션 교체 등)
                log.info("Twosome store binding lost, re-setting store (sessionKey={}, menuCd={})", sessionKey, menuCd);
                setStoreInfo(session);
                html = twosomeStoreApiClient.fetchMenuDetailHtml(session.getContext(), menuCd, midCd);
            }
            touchAndPersist(session);
            return html;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    /**
     * 퍼스널 옵션(커스텀) 패널 HTML 조회. 지정 세션 사용 (읽기 전용).
     *
     * @param variantMenuCd 변형 메뉴 코드 (getNewMenuInfoAjax 결과)
     * @return 커스텀 패널 HTML 조각 (커스텀 없는 메뉴는 빈 문자열)
     */
    public String getMenuCustomOptionsHtml(String sessionKey, String variantMenuCd) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            String html = twosomeStoreApiClient.fetchMenuCustomOptionsHtml(
                    session.getContext(), variantMenuCd, STORE_CD, "Y");
            touchAndPersist(session);
            return html;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    /**
     * 선택 옵션 조합으로 변형 메뉴 코드 조회. 지정 세션 사용.
     */
    public JsonNode resolveVariantMenu(String sessionKey, String menuCd, List<String> opts) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            JsonNode variant = twosomeStoreApiClient.resolveVariantMenu(
                    session.getContext(), menuCd, STORE_CD, opts);
            touchAndPersist(session);
            return variant;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    /**
     * 옵션 조회에 사용할 세션 key 결정: 지정 대표(memberId) 세션이 ACTIVE면 대표, 아니면 관리자 세션.
     */
    public String resolveOptionSessionKey(Long repMemberId) {
        if (repMemberId != null
                && "ACTIVE".equals(getSessionStatus(repKey(repMemberId)).getStatus())) {
            return repKey(repMemberId);
        }
        return ACTIVE_KEY; // 세션은 실제로 투썸을 부르는 메서드가 확인한다. DB 에 저장된 옵션은 세션 없이도 준다
    }

    JsonNode getOrderHistory(String sessionKey, String startDate, String endDate, int pageNum) {
        return executeReadOnly(sessionKey, context ->
                twosomeStoreApiClient.fetchOrderHistory(context, startDate, endDate, pageNum));
    }

    String getOrderDetailHtml(String sessionKey, String ordNo) {
        return executeReadOnly(sessionKey, context ->
                twosomeStoreApiClient.fetchOrderDetailHtml(context, ordNo));
    }

    JsonNode getOrderCustomList(String sessionKey, String ordNo, String ordDtlNo) {
        return executeReadOnly(sessionKey, context ->
                twosomeStoreApiClient.fetchOrderCustomList(context, ordNo, ordDtlNo));
    }

    String getReceiptHtml(String sessionKey, String receiptNo) {
        return executeReadOnly(sessionKey, context ->
                twosomeStoreApiClient.fetchReceiptHtml(context, receiptNo));
    }

    JsonNode getReceiptData(String sessionKey, String receiptNo, String custNo) {
        return executeReadOnly(sessionKey, context ->
                twosomeStoreApiClient.fetchReceiptData(context, receiptNo, custNo));
    }

    private <T> T executeReadOnly(String sessionKey,
                                  java.util.function.Function<TwosomeStoreSessionContext, T> action) {
        StoreSession session = requireSessionByKey(sessionKey, "투썸 로그인이 필요합니다.");
        try {
            T result = action.apply(session.getContext());
            touchAndPersist(session);
            return result;
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    // ==================== 매장 상세 (5분 인메모리 캐시, 세션 불필요) ====================

    private static final Duration STORE_DETAIL_CACHE_TTL = Duration.ofMinutes(5);

    private volatile TwosomeStoreInfoResponse cachedStoreInfo;
    private volatile LocalDateTime cachedStoreInfoAt;
    private final AtomicReference<FutureTask<TwosomeStoreInfoResponse>> storeInfoFetch = new AtomicReference<>();

    /**
     * 매장 상세 정보 조회. 한 요청만 갱신하고 다른 요청은 기존 캐시를 사용한다.
     * ACTIVE 관리자 세션이 있으면 그 컨텍스트로, 없으면 익명 컨텍스트로 호출한다.
     * 예외 발생 시 캐시가 있으면 캐시를 반환하고, 없으면 예외를 전파한다.
     */
    public TwosomeStoreInfoResponse getStoreInfo() {
        if (cachedStoreInfo != null && cachedStoreInfoAt != null
                && Duration.between(cachedStoreInfoAt, LocalDateTime.now())
                        .compareTo(STORE_DETAIL_CACHE_TTL) < 0) {
            return cachedStoreInfo;
        }

        FutureTask<TwosomeStoreInfoResponse> newTask = new FutureTask<>(this::fetchStoreInfo);
        FutureTask<TwosomeStoreInfoResponse> task = storeInfoFetch.updateAndGet(
                current -> current != null ? current : newTask);
        boolean owner = task == newTask;
        if (owner) {
            task.run();
        } else if (cachedStoreInfo != null) {
            return cachedStoreInfo;
        }

        try {
            return task.get(20, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new TwosomeStoreException("매장 정보 조회가 중단되었습니다.", e);
        } catch (ExecutionException e) {
            if (e.getCause() instanceof TwosomeStoreException storeException) {
                throw storeException;
            }
            throw new TwosomeStoreException("매장 정보 조회에 실패했습니다.", e.getCause());
        } catch (TimeoutException e) {
            if (cachedStoreInfo != null) {
                return cachedStoreInfo;
            }
            throw new TwosomeStoreException("매장 정보 조회 시간이 초과되었습니다.", e);
        } finally {
            if (owner) {
                storeInfoFetch.compareAndSet(task, null);
            }
        }
    }

    private TwosomeStoreInfoResponse fetchStoreInfo() {
        try {
            JsonNode storeList = twosomeStoreApiClient.fetchStoreDetailInfo(
                    obtainStoreInfoContext(), STORE_CD, STORE_LAT, STORE_LONGI);
            TwosomeStoreInfoResponse storeInfo = parseStoreInfo(storeList);
            cachedStoreInfo = storeInfo;
            cachedStoreInfoAt = LocalDateTime.now();
            log.info("Fetched twosome store detail: {} (ordTime={})", storeInfo.getStoreNm(), storeInfo.getOrdTime());
            return storeInfo;
        } catch (TwosomeStoreException e) {
            if (cachedStoreInfo != null) {
                log.warn("Store detail fetch failed, returning cached value: {}", e.getMessage());
                return cachedStoreInfo;
            }
            throw e;
        }
    }

    /** ACTIVE 관리자 세션의 컨텍스트, 없으면 익명 컨텍스트 (storeDetailInfo는 세션 불필요) */
    private TwosomeStoreSessionContext obtainStoreInfoContext() {
        StoreSession admin = sessionStore.get(ACTIVE_KEY);
        if (admin != null && !admin.isPending()
                && admin.getStatus() != SessionStatus.EXPIRED && !admin.isIdleExpired()) {
            return admin.getContext();
        }
        return new TwosomeStoreSessionContext();
    }

    private TwosomeStoreInfoResponse parseStoreInfo(JsonNode storeList) {
        JsonNode store = (storeList != null && storeList.isArray() && !storeList.isEmpty())
                ? storeList.get(0)
                : null;
        if (store == null) {
            throw new TwosomeStoreException("매장 상세 응답이 비어 있습니다.");
        }
        TwosomeStoreInfoResponse response = new TwosomeStoreInfoResponse();
        response.setStoreNm(textOf(store, "STORE_NM"));
        response.setOrdTime(textOf(store, "ORD_TIME"));
        response.setOvertimeOrderYn(textOf(store, "OVERTIME_ORDER_YN"));
        response.setEasmPrvtYn(textOf(store, "EASM_PRVT_YN"));
        response.setFacilities(parseStoreFacilities(textOf(store, "OPT_CD_JSON")));
        return response;
    }

    /** OPT_CD_JSON: "[{\"CD\":\"01\",\"NM\":\"투썸오더\",\"REF\":\"twosomeorder\"},...]" */
    private List<TwosomeStoreInfoResponse.Facility> parseStoreFacilities(String optCdJson) {
        List<TwosomeStoreInfoResponse.Facility> facilities = new ArrayList<>();
        if (optCdJson == null || optCdJson.isBlank()) {
            return facilities;
        }
        try {
            JsonNode array = objectMapper.readTree(optCdJson);
            if (array.isArray()) {
                for (JsonNode node : array) {
                    facilities.add(new TwosomeStoreInfoResponse.Facility(
                            textOf(node, "CD"), textOf(node, "NM"), textOf(node, "REF")));
                }
            }
        } catch (JsonProcessingException e) {
            log.warn("Failed to parse OPT_CD_JSON (ignored): {}", e.getMessage());
        }
        return facilities;
    }

    // ==================== 낮은 수준 헬퍼 ====================

    /**
     * 관리자 ACTIVE 세션 확인. 유휴 30분 경과 시 EXPIRED 처리 후 예외.
     */
    private StoreSession requireActiveSession() {
        return requireSessionByKey(ACTIVE_KEY, "투썸 로그인이 필요합니다.");
    }

    /**
     * 지정 key 세션 확인. 세션 없으면 notLoggedInMessage, 유휴 30분 경과 시 EXPIRED 처리 후 예외.
     */
    private StoreSession requireSessionByKey(String sessionKey, String notLoggedInMessage) {
        StoreSession session = sessionStore.get(sessionKey);
        if (session == null || session.isPending()) {
            throw new TwosomeStoreSessionExpiredException(notLoggedInMessage);
        }
        synchronized (sessionLock) {
            if (session.getStatus() == SessionStatus.EXPIRED || session.isIdleExpired()) {
                session.setStatus(SessionStatus.EXPIRED);
                throw new TwosomeStoreSessionExpiredException(
                        "투썸 세션이 만료되었습니다. 다시 로그인해주세요.");
            }
        }
        return session;
    }

    private static String repKey(Long memberId) {
        return REP_KEY_PREFIX + memberId;
    }

    /** 대표 세션 key ("rep:{memberId}") — 컨트롤러/다른 서비스에서 대표 세션 조작 시 사용 */
    public static String repSessionKey(Long memberId) {
        return REP_KEY_PREFIX + memberId;
    }

    /** 헬스 이벤트용 세션 소유자 표기 */
    private static String ownerLabel(String sessionKey) {
        return ACTIVE_KEY.equals(sessionKey) ? "관리자" : "대표";
    }

    /** 담기 전과, 수량 변경에서 지우기 전에 매장을 다시 지정한다. 여기서 만료가 확인돼도 다른 호출처럼 세션을 만료로 바꾼다 */
    private void bindStore(String sessionKey, StoreSession session) {
        try {
            setStoreInfo(session);
        } catch (TwosomeStoreSessionExpiredException e) {
            expire(sessionKey, session);
            throw e;
        }
    }

    private String setStoreInfo(StoreSession session) {
        String storeNm = twosomeStoreApiClient.setStoreInfo(
                session.getContext(), STORE_CD, STORE_LAT, STORE_LONGI);
        session.setStoreNm(storeNm);
        touchAndPersist(session);
        return storeNm;
    }

    private void touchAndPersist(StoreSession session) {
        session.touch();
        persistSession(session);
    }

    private void persistSession(StoreSession session) {
        String sessionKey = session.getSessionKey();
        if (sessionKey == null) {
            return;
        }
        synchronized (sessionLock) {
            if (sessionStore.get(sessionKey) != session || session.getStatus() != SessionStatus.ACTIVE) {
                return;
            }
        }
        sessionRedisStore.save(sessionKey, new TwosomeSessionRedisStore.StoredSession(
                session.getContext().snapshotCookies(),
                session.getStoreNm(),
                session.getLoginId(),
                session.getLoggedInAt() != null ? session.getLoggedInAt() : LocalDateTime.now()));

        // 저장하는 사이 로그아웃하거나 새로 로그인했으면 그 상태를 따른다
        StoreSession current;
        synchronized (sessionLock) {
            current = sessionStore.get(sessionKey);
        }
        if (current == null) {
            sessionRedisStore.delete(sessionKey);
        } else if (current != session) {
            persistSession(current);
        }
    }

    /** 저장된 기록은 지우지 않는다. 남아 있어야 재시작한 뒤에도 자동 재로그인 대상이 된다. */
    private void expire(String sessionKey, StoreSession session) {
        synchronized (sessionLock) {
            if (sessionStore.get(sessionKey) != session) {
                return;
            }
            session.setStatus(SessionStatus.EXPIRED);
        }
        log.info("Twosome session expired (key={})", sessionKey);
    }

    private void purgeExpiredPendingSessions() {
        sessionStore.entrySet().removeIf(entry ->
                entry.getValue().isPending() && entry.getValue().isPendingExpired());
    }

    private TwosomeMenu findMenu(String menuCd, String midCd) {
        if (menuCd == null || menuCd.isBlank()) {
            return null;
        }
        return (midCd != null && !midCd.isBlank()
                ? twosomeMenuRepository.findByMenuCdAndMidCd(menuCd, midCd)
                : twosomeMenuRepository.findFirstByMenuCdOrderByIdAsc(menuCd))
                .orElse(null);
    }

    /**
     * 화면이 읽은 뒤 담겼거나 바뀐 주문, 이미 결제한 주문, 대표와 부서가 다른 주문은 담지 않는다.
     * 같은 대표의 장바구니 잠금 안에서 불린다.
     *
     * @return 담은 뒤에도 그대로인지 비교할 주문의 퍼스널 옵션 원문. 팀 주문이 아니거나 메뉴를 찾지 못했으면 null
     */
    private String requireAddableOrder(String sessionKey, TwosomeCartItemRequest item, TwosomeMenu menu) {
        if (item.getOrderId() == null || menu == null) {
            return null;
        }
        return orderRepository.findAddableCustom(
                        item.getOrderId(), menu.getId(), item.getVariantMenuCd(), joinOpts(item),
                        item.getCartReflectedAt(), repMemberId(sessionKey))
                .filter(saved -> isSameCustom(saved, item))
                .orElseThrow(() -> new TwosomeStoreException(
                        "이미 담았거나 결제했거나 내용이 바뀌었거나 대표와 부서가 다른 주문이라 담지 않았습니다. 새로고침 후 확인해주세요."));
    }

    /** 주문의 variantOpts 와 같은 형식 */
    private static String joinOpts(TwosomeCartItemRequest item) {
        return item.getOpts() == null ? "" : String.join(",", item.getOpts());
    }

    private boolean isSameCustom(String saved, TwosomeCartItemRequest item) {
        try {
            JsonNode savedOptions = objectMapper.readTree(saved.isBlank() ? "[]" : saved);
            JsonNode requestedOptions = objectMapper.valueToTree(item.getCstmInfo());
            return savedOptions.isEmpty() && requestedOptions.isEmpty() || savedOptions.equals(requestedOptions);
        } catch (JsonProcessingException e) {
            log.warn("Failed to read saved personal options (orderId={}): {}", item.getOrderId(), e.getOriginalMessage());
            return false;
        }
    }

    private static Long repMemberId(String sessionKey) {
        return sessionKey.startsWith(REP_KEY_PREFIX) ? Long.valueOf(sessionKey.substring(REP_KEY_PREFIX.length())) : null;
    }

    /** 담을 수 있는 메뉴와 옵션인지 확인한다. 투썸 연동이 없을 때 저장한 주문은 변형 코드가 비어 있어 여기서 채운다. */
    private void validateCartItem(String sessionKey, TwosomeCartItemRequest item, TwosomeMenu menu) {
        if (menu == null) {
            throw new TwosomeStoreException("메뉴 정보를 찾을 수 없습니다. 메뉴를 새로고침한 뒤 다시 선택해주세요.");
        }
        TwosomeMenuOptionService optionService = twosomeMenuOptionServiceProvider.getObject();
        TwosomeMenuOptionsResponse options = optionService.getMenuOptions(sessionKey, item.getMenuCd(), menu.getMidCd());
        if (!options.isParsed()) {
            throw new TwosomeStoreException(options.getMessage() != null
                    ? options.getMessage()
                    : "옵션 정보를 확인하지 못해 장바구니에 담을 수 없습니다.");
        }
        String variantMenuCd = item.getVariantMenuCd();
        boolean hasVariant = variantMenuCd != null && !variantMenuCd.isBlank();
        if (options.getGroups() == null || options.getGroups().isEmpty()) {
            // 옵션이 없으면 아래 조합 확인을 거치지 않으므로, 다른 메뉴의 코드가 실려 왔는지 여기서 본다
            if (hasVariant && !variantMenuCd.equals(menu.getDefaultMenuCd()) && !variantMenuCd.equals(menu.getMenuCd())) {
                throw new TwosomeStoreException("메뉴와 맞지 않는 옵션 코드라 담지 않았습니다. 메뉴를 다시 선택해주세요.");
            }
            return;
        }
        if (item.getOpts() == null || item.getOpts().isEmpty()) {
            throw new TwosomeStoreException("옵션 정보가 없어 장바구니에 담을 수 없습니다. 모든 옵션을 선택해주세요.");
        }
        for (TwosomeMenuOptionsResponse.OptionGroup group : options.getGroups()) {
            boolean selected = group.getOptions() != null && group.getOptions().stream()
                    .anyMatch(option -> item.getOpts().contains(option.getOpts()));
            if (!selected) {
                throw new TwosomeStoreException("'" + group.getGrpNm() + "' 옵션을 선택해주세요.");
            }
        }
        TwosomeVariantResolveResponse resolved = optionService.resolveVariant(sessionKey,
                new TwosomeVariantResolveRequest(item.getMenuCd(), item.getOpts()));
        if (resolved == null || resolved.getVariantMenuCd() == null
                || hasVariant && !resolved.getVariantMenuCd().equals(variantMenuCd)
                || resolved.getPrice() == null || resolved.getPrice() <= 0) {
            throw new TwosomeStoreException("옵션 조합 또는 가격이 올바르지 않아 장바구니에 담을 수 없습니다. 옵션을 다시 선택해주세요.");
        }
        item.setVariantMenuCd(resolved.getVariantMenuCd());
    }

    private TwosomeCartItemResponse findNewZeroPricedItem(
            List<TwosomeCartItemResponse> beforeCart,
            List<TwosomeCartItemResponse> afterCart,
            TwosomeCartItemRequest request) {
        Set<String> beforeKeys = new HashSet<>();
        for (TwosomeCartItemResponse item : beforeCart) {
            beforeKeys.add(cartKey(item));
        }
        String expectedMenuCd = request.getVariantMenuCd() != null && !request.getVariantMenuCd().isBlank()
                ? request.getVariantMenuCd()
                : request.getMenuCd();
        for (TwosomeCartItemResponse item : afterCart) {
            boolean sameMenu = expectedMenuCd.equals(item.getMenuCd())
                    || request.getMenuCd().equals(item.getUpMenuCd());
            if (sameMenu && !beforeKeys.contains(cartKey(item))
                    && item.getPrice() != null && item.getPrice() <= 0) {
                return item;
            }
        }
        return null;
    }

    private String cartKey(TwosomeCartItemResponse item) {
        return item.getCartNo() + ":" + item.getCartDtlNo();
    }

    private String buildCartInfoJson(TwosomeCartItemRequest item, TwosomeMenu menu) {
        // 변형 코드(옵션 조합 결과)가 있으면 MENU_CD=변형, UP_MENU_CD=기본 코드
        // 옵션 조합이 없는 메뉴는 매장이 제공한 기본 변형 코드를 사용해 기본 코드의 0원 응답을 방지한다.
        String menuCd = (item.getVariantMenuCd() != null && !item.getVariantMenuCd().isBlank())
                ? item.getVariantMenuCd()
                : (menu != null && menu.getDefaultMenuCd() != null && !menu.getDefaultMenuCd().isBlank()
                        ? menu.getDefaultMenuCd() : item.getMenuCd());
        String upMenuCd = (item.getUpMenuCd() != null && !item.getUpMenuCd().isBlank())
                ? item.getUpMenuCd()
                : item.getMenuCd();
        String midCd = (item.getMidCd() != null && !item.getMidCd().isBlank())
                ? item.getMidCd()
                : (menu != null ? menu.getMidCd() : null);
        if (menuCd == null || menuCd.isBlank() || midCd == null || midCd.isBlank()) {
            throw new TwosomeStoreException("메뉴 코드/중분류 코드가 올바르지 않습니다.");
        }
        int qty = (item.getQty() != null && item.getQty() > 0) ? item.getQty() : 1;

        Map<String, Object> cartInfo = new LinkedHashMap<>();
        cartInfo.put("CART_GBCD", "10");
        cartInfo.put("MENU_CD", menuCd);
        cartInfo.put("UP_MENU_CD", upMenuCd);
        cartInfo.put("BRND_CD", BRND_CD);
        cartInfo.put("STORE_CD", STORE_CD);
        cartInfo.put("CATG_ID", "");
        cartInfo.put("SET_MENU_YN", "N");
        cartInfo.put("ORD_CNT", String.valueOf(qty));
        cartInfo.put("MID_CD", midCd);
        cartInfo.put("cartCstmInfo", item.getCstmInfo() != null ? item.getCstmInfo() : List.of());

        try {
            return objectMapper.writeValueAsString(cartInfo);
        } catch (JsonProcessingException e) {
            throw new TwosomeStoreException("장바구니 요청을 만들지 못했습니다.", e);
        }
    }

    private void sleepBetweenCartAdds() {
        try {
            Thread.sleep(CART_ADD_INTERVAL_MS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static String menuKey(String menuCd, String midCd) {
        return menuCd + "|" + (midCd != null ? midCd : "");
    }

    /**
     * 매장 메뉴 upsert: (menuCd, midCd) 기준으로 없으면 신규, 있으면 매장 정보로 갱신.
     * 목록에서 제외된 항목은 refreshStoreMenus에서 주문 화면 비활성화하고, 재판매 시 del_yn=N으로 복구한다.
     */
    private List<TwosomeMenu> upsertStoreMenus(List<TwosomeMenuItem> items, Map<String, TwosomeMenu> existingByMenuCd) {
        Set<String> fetchedMenuCds = new HashSet<>();
        List<TwosomeMenu> toSave = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now();

        for (TwosomeMenuItem item : items) {
            if (item.getMenuCd() == null || item.getMenuCd().isBlank()) {
                continue;
            }
            if (!fetchedMenuCds.add(menuKey(item.getMenuCd(), item.getMidCd()))) {
                continue;
            }

            TwosomeMenu menu = existingByMenuCd.get(menuKey(item.getMenuCd(), item.getMidCd()));
            if (menu == null) {
                menu = new TwosomeMenu();
                menu.setMenuCd(item.getMenuCd());
                menu.setDelYn("N");
                menu.setCreatedDate(now);
            }
            boolean optionStructureChanged = menu.getId() == null
                    || !java.util.Objects.equals(menu.getMidCd(), item.getMidCd())
                    || !java.util.Objects.equals(menu.getDefaultMenuCd(), item.getDefaultMenuCd());
            menu.setMenuNm(item.getMenuNm());
            menu.setEnMenuNm(item.getEnMenuNm());
            menu.setGrtCd(item.getGrtCd());
            menu.setGrtNm(item.getGrtNm());
            menu.setMidCd(item.getMidCd());
            menu.setMidNm(item.getMidNm());
            menu.setMenuImg(item.getMenuImg());
            menu.setMenuImg01(item.getMenuImg01());
            menu.setMenuImg02(item.getMenuImg02());
            menu.setMenuImg03(item.getMenuImg03());
            menu.setBadgCd(item.getBadgCd());
            menu.setBadgNm(item.getBadgNm());
            menu.setSaleAmt(parseSaleAmt(item.getSaleAmt())); // 0(가격 미산정)은 null
            menu.setSalesPsblQty(item.getSalesPsblQty());     // -1=무제한 그대로
            menu.setDefaultMenuCd(item.getDefaultMenuCd());
            menu.setUseFrDt(item.getUseFrDt());
            menu.setSortOrd(item.getSortOrd());
            menu.setDmDisplayNo(item.getDmDisplayNo());
            menu.setDelYn("N");
            if (optionStructureChanged) {
                menu.setOptionData(null);
            }
            toSave.add(menu);
        }

        twosomeMenuRepository.saveAll(toSave);
        return toSave;
    }

    // ==================== 세션 레코드 ====================

    @Getter
    private static class StoreSession {

        private final TwosomeStoreSessionContext context;
        private final LocalDateTime createdAt;
        /** pending(캡차 발급) 컨텍스트 여부. 로그인 성공 시 false로 전환 */
        private boolean pending;
        private volatile SessionStatus status;
        private volatile LocalDateTime lastUsedAt;
        private volatile String source = "FRESH";
        private String sessionKey;
        private String loginId;
        @Setter
        private LocalDateTime loggedInAt;
        @Setter
        private volatile String storeNm;

        StoreSession(TwosomeStoreSessionContext context) {
            this(context, false);
        }

        StoreSession(TwosomeStoreSessionContext context, boolean pending) {
            this.context = context;
            this.createdAt = LocalDateTime.now();
            this.pending = pending;
            this.status = SessionStatus.NONE;
        }

        /** pending 컨텍스트 5분 만료 여부 */
        boolean isPendingExpired() {
            return Duration.between(createdAt, LocalDateTime.now()).compareTo(PENDING_TIMEOUT) >= 0;
        }

        /** ACTIVE 세션 유휴 30분 만료 여부 (슬라이딩) */
        boolean isIdleExpired() {
            return lastUsedAt != null
                    && Duration.between(lastUsedAt, LocalDateTime.now()).compareTo(SESSION_IDLE_TIMEOUT) >= 0;
        }

        long getRemainingMinutes() {
            if (lastUsedAt == null) {
                return SESSION_IDLE_TIMEOUT.toMinutes();
            }
            long elapsed = Duration.between(lastUsedAt, LocalDateTime.now()).toMinutes();
            return Math.max(0, SESSION_IDLE_TIMEOUT.toMinutes() - elapsed);
        }

        void promoteToActive(String sessionKey, String loginId) {
            this.pending = false;
            this.status = SessionStatus.ACTIVE;
            this.sessionKey = sessionKey;
            this.loginId = loginId;
            if (this.loggedInAt == null) {
                this.loggedInAt = LocalDateTime.now();
            }
            touch();
        }

        void markAsRestored() {
            this.source = "RESTORED";
        }

        void touch() {
            this.lastUsedAt = LocalDateTime.now();
        }

        void setStatus(SessionStatus status) {
            this.status = status;
        }
    }
}
