package com.example.coffeeorder.service;

import com.example.coffeeorder.dto.OrderCreateDto;
import com.example.coffeeorder.dto.OrderResponseDto;
import com.example.coffeeorder.entity.Department;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.entity.Team;
import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.repository.DepartmentRepository;
import com.example.coffeeorder.repository.OrderRepository;
import com.example.coffeeorder.repository.TeamRepository;
import com.example.coffeeorder.repository.TwosomeMenuRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class OrderService {

    private final OrderRepository orderRepository;
    private final TeamRepository teamRepository;
    private final TwosomeMenuRepository twosomeMenuRepository;
    private final DepartmentRepository departmentRepository;

    // 한국 시간 기준 ZoneId
    private static final ZoneId KOREA_ZONE = ZoneId.of("Asia/Seoul");

    // 오늘 주문 전체 조회 (하위 호환용)
    public List<Order> findTodayOrders() {
        return orderRepository.findByOrderDateAndDelYn(LocalDate.now(KOREA_ZONE), "N");
    }

    // 부서별 오늘 주문 조회
    public List<Order> findTodayOrdersByDepartment(Long departmentId) {
        return orderRepository.findByDepartmentIdAndOrderDateAndDelYn(
            departmentId, LocalDate.now(KOREA_ZONE), "N");
    }

    // 특정 날짜 주문 조회 (하위 호환용)
    public List<Order> findOrdersByDate(LocalDate date) {
        return orderRepository.findByOrderDateAndDelYn(date, "N");
    }

    // 부서별 특정 날짜 주문 조회
    public List<Order> findOrdersByDepartmentAndDate(Long departmentId, LocalDate date) {
        return orderRepository.findByDepartmentIdAndOrderDateAndDelYn(departmentId, date, "N");
    }

    // ID로 조회
    public Optional<Order> findById(Long id) {
        return orderRepository.findById(id);
    }

    // 주문 생성 (DTO 사용)
    @Transactional
    public Long createOrderFromDto(OrderCreateDto dto) {
        // Team 조회
        Team team = teamRepository.findById(dto.getTeamId())
                .filter(found -> "N".equals(found.getDelYn()))
                .orElseThrow(() -> new IllegalArgumentException("팀원을 찾을 수 없습니다. 새로고침한 뒤 다시 선택해주세요."));

        // Order 날짜 설정 - 한국 시간 기준
        LocalDate orderDate = dto.getOrderDate() != null ? dto.getOrderDate() : LocalDate.now(KOREA_ZONE);

        // Order 엔티티 생성
        Order order = new Order();
        order.setTeam(team);
        order.setPersonalOption(dto.getPersonalOption());
        order.setOrderDate(orderDate);
        order.setVariantMenuCd(dto.getVariantMenuCd());
        order.setVariantOpts(dto.getVariantOpts());
        order.setCstmInfo(dto.getCstmInfo());

        // 부서는 팀원의 부서를 따르고, 팀원에게 부서가 없을 때만 요청한 부서를 쓴다
        Department department = team.getDepartment();
        if (department == null && dto.getDepartmentId() != null) {
            department = departmentRepository.findById(dto.getDepartmentId())
                    .orElseThrow(() -> new IllegalArgumentException("부서를 찾을 수 없습니다."));
        }
        if (department != null && !"N".equals(department.getDelYn())) {
            throw new IllegalArgumentException("삭제된 부서입니다. 새로고침한 뒤 부서를 다시 선택해주세요.");
        }
        order.setDepartment(department);

        // 주문 생성은 항상 투썸 메뉴 기준 (CUSTOM 모드는 제거됨)
        order.setTwosomeMenu(requireSellingMenu(dto.getTwosomeMenuId()));
        order.setMenuType("TWOSOME");

        Order savedOrder = orderRepository.save(order);
        // 저장된 ID만 반환 (사용자 입력으로부터 완전히 분리)
        return savedOrder.getId();
    }

    // ID로 OrderResponseDto 조회
    public OrderResponseDto getOrderResponseById(Long id) throws Exception {
        Order order = orderRepository.findById(id)
                .orElseThrow(() -> new Exception("주문을 찾을 수 없습니다."));
        return OrderResponseDto.from(order);
    }

    /**
     * 주문 수정. 저장하면 반영 기록이 지워지므로 장바구니에서 뺄 바꾸기 전 주문을 돌려준다.
     *
     * @return 바꾸기 전 주문. 주문이 없으면 null
     * @throws IllegalStateException 이미 취소된 주문
     * @throws IllegalArgumentException 메뉴를 고르지 않았거나 판매하지 않는 메뉴
     */
    @Transactional
    public OrderResponseDto updateOrder(Long id, Order updatedOrder) {
        Order order = orderRepository.findForUpdate(id).orElse(null);
        if (order == null) {
            return null;
        }
        if (!"N".equals(order.getDelYn())) {
            throw new IllegalStateException("이미 취소된 주문입니다.");
        }
        OrderResponseDto previous = OrderResponseDto.from(order);

        // 메뉴 타입 업데이트 (레거시 구분용, 신규 주문은 항상 TWOSOME)
        if (updatedOrder.getMenuType() != null) {
            order.setMenuType(updatedOrder.getMenuType());
        }

        // 주문 수정은 항상 투썸 메뉴 기준 (CUSTOM 모드는 제거됨)
        order.setTwosomeMenu(requireSellingMenu(
                updatedOrder.getTwosomeMenu() != null ? updatedOrder.getTwosomeMenu().getId() : null));
        order.setPersonalOption(updatedOrder.getPersonalOption());

        // 변형 정보 갱신. 담거나 결제한 음료와 달라지므로 반영 기록과 결제 연결을 지운다
        order.setVariantMenuCd(updatedOrder.getVariantMenuCd());
        order.setVariantOpts(updatedOrder.getVariantOpts());
        order.setCstmInfo(updatedOrder.getCstmInfo());
        order.setCartReflectedAt(null);
        order.setCartReflectedBy(null);
        order.setExternalOrderId(null);
        order.setExternalOrderNo(null);
        order.setExternalOrderStatus(null);
        order.setExternalOrderLinkedAt(null);

        orderRepository.save(order);
        return previous;
    }

    private TwosomeMenu requireSellingMenu(Long menuId) {
        if (menuId == null) {
            throw new IllegalArgumentException("투썸 메뉴를 선택해주세요.");
        }
        return twosomeMenuRepository.findById(menuId)
                .filter(menu -> "N".equals(menu.getDelYn()))
                .orElseThrow(() -> new IllegalArgumentException("지금 판매하지 않는 메뉴입니다. 다른 메뉴를 선택해주세요."));
    }

    /**
     * 주문의 장바구니 반영 일시를 일괄 갱신한다. 존재하지 않는 id는 조용히 스킵.
     *
     * @return 갱신 건수
     */
    @Transactional
    public int markCartReflected(List<Long> orderIds, Long repMemberId) {
        if (orderIds == null || orderIds.isEmpty()) {
            return 0;
        }
        return orderRepository.markReflected(orderIds, repMemberId, LocalDateTime.now());
    }

    /**
     * 소프트 삭제.
     *
     * @return 취소하기 전 주문. 주문이 없거나 이미 취소됐으면 null
     */
    @Transactional
    public OrderResponseDto softDelete(Long id) {
        Order order = orderRepository.findForUpdate(id).orElse(null);
        if (order == null || !"N".equals(order.getDelYn())) {
            return null;
        }
        OrderResponseDto previous = OrderResponseDto.from(order);
        order.setDelYn("Y");
        orderRepository.save(order);
        return previous;
    }

    // 특정 팀원의 오늘 주문 조회
    public List<Order> findTodayOrderByTeam(Long teamId) {
        return teamRepository.findById(teamId)
                .map(team -> orderRepository.findByTeamAndOrderDateAndDelYn(
                        team, LocalDate.now(KOREA_ZONE), "N"))
                .orElseGet(List::of);
    }

    // 특정 팀원의 최근 주문 조회
    public Optional<Order> findLatestOrderByTeam(Long teamId) {
        Optional<Team> team = teamRepository.findById(teamId);
        if (team.isPresent()) {
            return orderRepository.findTopByTeamAndDelYnOrderByOrderDateDescCreatedTimeDesc(
                team.get(),
                "N"
            );
        }
        return Optional.empty();
    }
}
