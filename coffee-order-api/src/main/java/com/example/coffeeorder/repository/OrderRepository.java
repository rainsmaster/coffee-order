package com.example.coffeeorder.repository;

import com.example.coffeeorder.entity.Department;
import com.example.coffeeorder.entity.Order;
import com.example.coffeeorder.entity.Team;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

@Repository
public interface OrderRepository extends JpaRepository<Order, Long> {
    List<Order> findByOrderDateAndDelYn(LocalDate orderDate, String delYn);

    // 부서별 날짜 주문 조회
    List<Order> findByDepartmentAndOrderDateAndDelYn(Department department, LocalDate orderDate, String delYn);

    // 부서 ID와 날짜로 주문 조회
    List<Order> findByDepartmentIdAndOrderDateAndDelYn(Long departmentId, LocalDate orderDate, String delYn);

    List<Order> findByTeamAndOrderDateAndDelYn(Team team, LocalDate orderDate, String delYn);

    // 특정 날짜에 팀원이 이미 주문했는지 확인
    boolean existsByTeamAndOrderDateAndDelYn(Team team, LocalDate orderDate, String delYn);

    // 투썸 메뉴 참조 이력 존재 여부 (메뉴 정책: 주문 이력 있으면 소프트삭제 보존)
    boolean existsByTwosomeMenuId(Long twosomeMenuId);

    // 특정 팀원의 최근 주문 조회 (날짜 내림차순, 생성시간 내림차순)
    Optional<Order> findTopByTeamAndDelYnOrderByOrderDateDescCreatedTimeDesc(Team team, String delYn);

    List<Order> findByExternalOrderId(Long externalOrderId);

    // 변경, 취소, 담김 기록이 겹쳐도 서로 덮어쓰지 않도록 주문을 잠그고 읽는다
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select o from Order o where o.id = :id")
    Optional<Order> findForUpdate(Long id);

    // 대표와 같은 부서이고, 결제하지 않았고, 담김 시각(담지 않았으면 null)과 메뉴가 화면에서 본 그대로인 주문의 퍼스널 옵션.
    // 먼저 읽어 둔 엔티티가 아닌 지금 값을 본다
    @Query("""
            select coalesce(o.cstmInfo, '') from Order o
            where o.id = :id and o.delYn = 'N' and o.twosomeMenu.id = :menuId
              and o.cartReflectedAt is not distinct from :reflectedAt
              and (o.externalOrderId is null or o.externalOrderStatus = '80')
              and coalesce(o.variantMenuCd, '') = coalesce(:variantMenuCd, '')
              and coalesce(o.variantOpts, '') = :variantOpts
              and o.department.id = (select m.team.department.id from Member m where m.id = :repId)""")
    Optional<String> findAddableCustom(Long id, Long menuId, String variantMenuCd, String variantOpts,
                                       LocalDateTime reflectedAt, Long repId);

    // 담는 사이 다른 사람이 담지 않았고 담은 메뉴와 주문서의 메뉴, 옵션이 같을 때만 반영 기록.
    // 주문할 때 확인하지 못한 변형 코드는 담은 코드로 채운다
    @Transactional
    @Modifying(clearAutomatically = true)
    @Query("""
            update Order o set o.cartReflectedAt = :now, o.cartReflectedBy = :repId, o.variantMenuCd = :addedMenuCd
            where o.id = :id and o.delYn = 'N' and o.twosomeMenu.id = :menuId
              and o.cartReflectedAt is not distinct from :reflectedAt
              and coalesce(o.variantMenuCd, '') = coalesce(:variantMenuCd, '')
              and coalesce(o.variantOpts, '') = :variantOpts
              and coalesce(o.cstmInfo, '') = :cstmInfo""")
    int markReflected(Long id, Long menuId, String variantMenuCd, String variantOpts, String cstmInfo,
                      LocalDateTime reflectedAt, String addedMenuCd, Long repId, LocalDateTime now);

    // 배포 전에 열어 둔 이전 화면의 반영 기록. 취소된 주문은 되살리지 않는다
    @Transactional
    @Modifying(clearAutomatically = true)
    @Query("""
            update Order o set o.cartReflectedAt = :now, o.cartReflectedBy = :repId
            where o.id in :ids and o.delYn = 'N'""")
    int markReflected(List<Long> ids, Long repId, LocalDateTime now);

    // 부서별 오늘 주문 수 조회
    long countByDepartmentIdAndOrderDateAndDelYn(Long departmentId, LocalDate orderDate, String delYn);
}
