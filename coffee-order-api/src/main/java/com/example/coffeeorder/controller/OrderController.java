package com.example.coffeeorder.controller;

import com.example.coffeeorder.dto.CartReflectedRequest;
import com.example.coffeeorder.dto.OrderCreateDto;
import com.example.coffeeorder.dto.OrderResponseDto;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.service.OrderCartService;
import com.example.coffeeorder.service.OrderService;
import com.example.coffeeorder.service.RepAuthService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Slf4j
@RestController
@RequestMapping("/api/orders")
@RequiredArgsConstructor
@CrossOrigin(origins = "http://localhost:3000")
public class OrderController {

    private final OrderService orderService;
    private final OrderCartService orderCartService;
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
        try {
            Long orderId = orderService.createOrderFromDto(orderDto);

            OrderResponseDto response = orderService.getOrderResponseById(orderId);

            return ResponseEntity.status(HttpStatus.CREATED).body(response);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (Exception e) {
            // 저장 오류 문구에는 SQL 이 섞일 수 있어 로그에만 남긴다
            log.error("Failed to create order (teamId={}, twosomeMenuId={})",
                    orderDto.getTeamId(), orderDto.getTwosomeMenuId(), e);
            return ResponseEntity.internalServerError()
                    .body(Map.of("error", "주문을 저장하지 못했습니다. 입력한 내용을 확인한 뒤 다시 시도해주세요."));
        }
    }

    // 주문 수정
    @PutMapping("/{id}")
    public ResponseEntity<Object> updateOrder(@PathVariable Long id, @RequestBody Order order) {
        OrderResponseDto previous;
        try {
            previous = orderService.updateOrder(id, order);
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(Map.of("error", e.getMessage()));
        } catch (IllegalStateException e) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("error", e.getMessage()));
        }
        if (previous == null) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(cartNotice(orderCartService.removeFromCart(previous)));
    }

    // 주문 삭제 (소프트 삭제). 새로고침하지 않은 이전 화면은 장바구니에서 직접 뺀 뒤 removeFromCart 없이 호출한다
    @DeleteMapping("/{id}")
    public ResponseEntity<Map<String, String>> deleteOrder(
            @PathVariable Long id,
            @RequestParam(defaultValue = "false") boolean removeFromCart) {
        OrderResponseDto previous = orderService.softDelete(id);
        if (previous == null && orderService.findById(id).isEmpty()) {
            return ResponseEntity.notFound().build();
        }
        return ResponseEntity.ok(cartNotice(
                removeFromCart && previous != null ? orderCartService.removeFromCart(previous) : null));
    }

    private static Map<String, String> cartNotice(String notice) {
        return Collections.singletonMap("cartNotice", notice);
    }

    // 배포 전에 열어 둔 이전 화면의 장바구니 반영 기록 (지금 화면은 담기 API가 기록)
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
                log.warn("장바구니 반영은 저장했지만 결제 관찰을 시작하지 못했습니다. repMemberId={}: {}",
                        request.getTargetRepMemberId(), e.getMessage());
                result.put("observationStatus", "CHECK_UNAVAILABLE");
            }
        }
        return ResponseEntity.ok(result);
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
