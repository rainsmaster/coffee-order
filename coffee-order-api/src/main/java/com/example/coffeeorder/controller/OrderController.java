package com.example.coffeeorder.controller;

import com.example.coffeeorder.dto.CartReflectedRequest;
import com.example.coffeeorder.dto.OrderCreateDto;
import com.example.coffeeorder.dto.OrderResponseDto;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.service.OrderCartService;
import com.example.coffeeorder.service.OrderService;
import com.example.coffeeorder.service.RepAuthService;
import com.example.coffeeorder.service.SettingsService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/orders")
@RequiredArgsConstructor
@CrossOrigin(origins = "http://localhost:3000")
public class OrderController {

    private final OrderService orderService;
    private final OrderCartService orderCartService;
    private final SettingsService settingsService;
    private final RepAuthService repAuthService;
    private final com.example.coffeeorder.service.TwosomePaymentObservationService paymentObservationService;

    // 오늘 주문 전체 조회 (부서별 필터링 지원)
    @GetMapping("/today")
    public ResponseEntity<List<OrderResponseDto>> getTodayOrders(
            @RequestParam(required = false) Long departmentId) {
        List<Order> orders;
        if (departmentId != null) {
            orders = orderService.findTodayOrdersByDepartment(departmentId);
        } else {
            orders = orderService.findTodayOrders();
        }
        List<OrderResponseDto> response = orders.stream()
                .map(OrderResponseDto::from)
                .toList();
        return ResponseEntity.ok(response);
    }

    // 특정 날짜 주문 조회 (부서별 필터링 지원)
    @GetMapping
    public ResponseEntity<List<OrderResponseDto>> getOrdersByDate(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date,
            @RequestParam(required = false) Long departmentId) {
        List<Order> orders;
        if (departmentId != null) {
            orders = orderService.findOrdersByDepartmentAndDate(departmentId, date);
        } else {
            orders = orderService.findOrdersByDate(date);
        }
        List<OrderResponseDto> response = orders.stream()
                .map(OrderResponseDto::from)
                .toList();
        return ResponseEntity.ok(response);
    }

    // ID로 조회
    @GetMapping("/{id}")
    public ResponseEntity<Order> getOrderById(@PathVariable Long id) {
        return orderService.findById(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    // 주문 생성
    @PostMapping
    public ResponseEntity<Object> createOrder(@Valid @RequestBody OrderCreateDto orderDto) {
        // 부서별 주문 가능 시간 체크
        boolean isAvailable = settingsService.isOrderAvailable(orderDto.getDepartmentId());

        if (!isAvailable) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "주문 마감 시간이 지났습니다."));
        }

        try {
            Long orderId = orderService.createOrderFromDto(orderDto);

            OrderResponseDto response = orderService.getOrderResponseById(orderId);

            return ResponseEntity.status(HttpStatus.CREATED).body(response);
        } catch (Exception e) {
            return ResponseEntity.status(HttpStatus.BAD_REQUEST)
                    .body(Map.of("error", e.getMessage()));
        }
    }

    // 주문 수정
    @PutMapping("/{id}")
    public ResponseEntity<Object> updateOrder(
            @PathVariable Long id,
            @RequestParam(required = false) Long departmentId,
            @RequestBody Order order) {
        // 부서별 주문 가능 시간 체크
        boolean isAvailable = settingsService.isOrderAvailable(departmentId);

        if (!isAvailable) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN)
                    .body(Map.of("error", "주문 마감 시간이 지났습니다."));
        }

        Order existing = orderService.findById(id).orElse(null);
        if (existing == null) {
            return ResponseEntity.notFound().build();
        }
        if (!"N".equals(existing.getDelYn())) {
            return ResponseEntity.status(HttpStatus.CONFLICT)
                    .body(Map.of("error", "이미 취소된 주문입니다."));
        }
        // 저장하면 반영 기록이 지워지므로 장바구니에서 뺄 기존 주문을 먼저 옮겨 둔다
        OrderResponseDto previous = OrderResponseDto.from(existing);
        orderService.updateOrder(id, order);
        return ResponseEntity.ok(cartNotice(orderCartService.removeFromCart(previous)));
    }

    // 주문 삭제 (소프트 삭제). 새로고침하지 않은 이전 화면은 장바구니에서 직접 뺀 뒤 removeFromCart 없이 호출한다
    @DeleteMapping("/{id}")
    public ResponseEntity<Map<String, String>> deleteOrder(
            @PathVariable Long id,
            @RequestParam(defaultValue = "false") boolean removeFromCart) {
        Order existing = orderService.findById(id).orElse(null);
        if (existing == null) {
            return ResponseEntity.notFound().build();
        }
        boolean canceled = !"N".equals(existing.getDelYn());
        OrderResponseDto previous = OrderResponseDto.from(existing);
        orderService.softDelete(id);
        return ResponseEntity.ok(cartNotice(
                removeFromCart && !canceled ? orderCartService.removeFromCart(previous) : null));
    }

    private static Map<String, String> cartNotice(String notice) {
        return Collections.singletonMap("cartNotice", notice);
    }

    // 주문의 장바구니 반영 일시 일괄 갱신 (일괄 담기 성공 후 마킹용)
    @PostMapping("/cart-reflected")
    public ResponseEntity<Map<String, Object>> markCartReflected(
            @Valid @RequestBody CartReflectedRequest request) {
        repAuthService.requireActiveMember(request.getTargetRepMemberId());
        int updatedCount = orderService.markCartReflected(
                request.getOrderIds(), request.getTargetRepMemberId());
        Map<String, Object> result = new HashMap<>();
        result.put("updatedCount", updatedCount);
        if (updatedCount > 0) {
            try {
                var observation = paymentObservationService.startObservation(
                        request.getTargetRepMemberId(), request.getOrderIds());
                result.put("observationStatus", observation.status());
            } catch (RuntimeException e) {
                org.slf4j.LoggerFactory.getLogger(OrderController.class).warn(
                        "장바구니 반영은 저장했지만 결제 관찰을 시작하지 못했습니다. repMemberId={}: {}",
                        request.getTargetRepMemberId(), e.getMessage());
                result.put("observationStatus", "CHECK_UNAVAILABLE");
            }
        }
        return ResponseEntity.ok(result);
    }

    // 날짜별 메뉴 집계
    @GetMapping("/summary")
    public ResponseEntity<Map<String, Object>> getMenuSummary(
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate date) {
        Map<String, Object> summary = orderService.getMenuSummaryByDate(date);
        return ResponseEntity.ok(summary);
    }

    // 특정 팀원의 오늘 주문 조회
    @GetMapping("/team/{teamId}/today")
    public ResponseEntity<List<Order>> getTodayOrderByTeam(@PathVariable Long teamId) {
        return ResponseEntity.ok(orderService.findTodayOrderByTeam(teamId));
    }

    // 특정 팀원의 최근 주문 조회
    @GetMapping("/team/{teamId}/latest")
    public ResponseEntity<OrderResponseDto> getLatestOrderByTeam(@PathVariable Long teamId) {
        return orderService.findLatestOrderByTeam(teamId)
                .map(order -> ResponseEntity.ok(OrderResponseDto.from(order)))
                .orElse(ResponseEntity.notFound().build());
    }
}
