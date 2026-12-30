import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { DateInput } from '@astryxdesign/core/DateInput';
import { orderAPI, teamAPI, repAPI } from '../services/api';
import { useDepartment } from '../context/DepartmentContext';
import AlertModal from '../components/AlertModal';
import ConfirmModal from '../components/ConfirmModal';
import LiveCartPanel from '../components/LiveCartPanel';
import PageHeader from '../components/PageHeader';
import useModal from '../hooks/useModal';
import { koreaDateKey as today } from '../utils/storeHours';
import './HistoryPage.css';
import './HistoryLayout.css';

const HistoryPage = ({ onOrderClick }) => {
  const { selectedDepartmentId } = useDepartment();
  const [selectedDate, setSelectedDate] = useState(() => today());
  const [orders, setOrders] = useState([]);
  const [todayOrders, setTodayOrders] = useState([]);
  const [teams, setTeams] = useState([]);
  const [reps, setReps] = useState(null); // null 은 아직 조회하지 못한 상태
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [cartSummary, setCartSummary] = useState('확인 중');
  const isTodayRef = useRef(true);
  const {
    isAlertOpen, alertConfig, showAlert, closeAlert,
    isConfirmOpen, confirmConfig, showConfirm, closeConfirm,
  } = useModal();
  const isToday = selectedDate === today();
  isTodayRef.current = isToday;
  const viewRef = useRef('');
  viewRef.current = `${selectedDate}/${selectedDepartmentId}`;

  const loadData = useCallback(async () => {
    if (!selectedDepartmentId) return;
    const view = `${selectedDate}/${selectedDepartmentId}`; // 날짜나 부서를 바꾼 뒤 늦게 온 응답을 버리는 데 사용
    setLoading(true);
    try {
      const [ordersData, teamsData, repsData] = await Promise.all([
        orderAPI.getByDate(selectedDate, selectedDepartmentId),
        teamAPI.getAll(selectedDepartmentId),
        repAPI.list(selectedDepartmentId),
      ]);
      if (viewRef.current !== view) return;
      const nextOrders = ordersData || [];
      setOrders(nextOrders);
      if (isTodayRef.current) setTodayOrders(nextOrders);
      setTeams(teamsData || []);
      setReps(repsData || []);
      setLoadFailed(false);
    } catch (err) {
      if (viewRef.current !== view) return;
      setLoadFailed(true);
      showAlert('주문 내역을 불러오지 못했습니다.');
    } finally {
      if (viewRef.current === view) setLoading(false);
    }
  }, [selectedDate, selectedDepartmentId, showAlert]);

  useEffect(() => {
    setTodayOrders([]);
    setTeams([]);
    setReps(null);
  }, [selectedDepartmentId]);

  useEffect(() => {
    setOrders([]); // 조회에 실패해도 이전 날짜나 부서의 주문이 남지 않게 한다
    loadData();
  }, [loadData]);

  const lastTodayRef = useRef(today());
  const handleTodayOrdersChange = useCallback((nextOrders) => {
    setTodayOrders(nextOrders);
    if (isTodayRef.current) {
      setOrders(nextOrders);
      setLoadFailed(false);
    }
    // 자정이 지나면 오늘을 보던 화면만 새 날짜로 옮긴다
    const before = lastTodayRef.current;
    lastTodayRef.current = today();
    setSelectedDate((date) => (date === before ? lastTodayRef.current : date));
  }, []);

  const handleCancelOrder = (order) => {
    showConfirm(`${order.teamName}님의 '${order.menuName}' 주문 한 건을 취소하시겠습니까?`, async () => {
      setLoading(true); // 장바구니에서 빼는 동안 다시 누르지 못하게 한다
      try {
        const result = await orderAPI.delete(order.id);
        await loadData();
        showAlert(['로컬 주문 기록을 취소했습니다.', result?.cartNotice].filter(Boolean).join(' '));
      } catch (err) {
        await loadData(); // 처리되고 응답만 못 받았을 수 있어 실제 상태를 다시 읽는다
        showAlert('주문 취소 결과를 확인하지 못했습니다. 주문 내역과 실제 장바구니를 확인해주세요.');
      } finally {
        setLoading(false);
      }
    });
  };

  const groupedSummary = useMemo(() => {
    const groups = {};
    orders.forEach((order) => {
      if (!order.menuName) return;
      const category = order.twosomeMenuCategory || '기타';
      if (!groups[category]) groups[category] = {};
      const item = groups[category][order.menuName] || { count: 0, options: {} };
      item.count += 1;
      const option = order.personalOption || '(옵션 없음)';
      item.options[option] = (item.options[option] || 0) + 1;
      groups[category][order.menuName] = item;
    });
    return groups;
  }, [orders]);

  const groupedOrders = useMemo(() => {
    const groups = new Map();
    orders.forEach((order) => {
      const key = order.teamId || order.teamName;
      if (!groups.has(key)) groups.set(key, { teamName: order.teamName, orders: [] });
      groups.get(key).orders.push(order);
    });
    return [...groups.values()];
  }, [orders]);

  const menuKindCount = useMemo(() => new Set(orders.map((order) => order.menuName).filter(Boolean)).size, [orders]);
  const pendingOrderCount = orders.filter((order) => order.twosomeMenuCode && !order.cartReflectedAt).length;
  const ordersUnknown = loadFailed && orders.length === 0; // 읽지 못한 것을 0건으로 보이지 않는다
  const orderCount = ordersUnknown ? '확인 못 함' : `${orders.length}건`;
  const orderedMemberIds = new Set(orders.map((order) => order.teamId));
  const unorderedMembers = teams.filter((team) => !orderedMemberIds.has(team.id));
  const repName = (id) => reps?.find((rep) => rep.id === id)?.name || `대표 ID ${id}`;

  return (
    <div className="history-page">
      <PageHeader title="주문 내역" description="실제 장바구니와 팀 주문 기록을 한 화면에서 확인하세요." />
      <nav className="history-overview" aria-label="주문 현황 바로가기">
        <a href="#live-cart-section">
          <span>실제 장바구니</span>
          <strong>{cartSummary}</strong>
          <small>선택한 대표의 현재 장바구니</small>
        </a>
        <a href="#individual-orders-section">
          <span>개인별 주문</span>
          <strong>{orderCount}{!ordersUnknown && ` · 미반영 ${pendingOrderCount}건`}</strong>
          <small>{selectedDate} 팀 주문서</small>
        </a>
        <a href="#menu-summary-section">
          <span>메뉴 집계</span>
          <strong>{ordersUnknown ? orderCount : `${menuKindCount}종`}</strong>
          <small>선택 날짜의 메뉴·옵션</small>
        </a>
      </nav>
      <LiveCartPanel
        departmentId={selectedDepartmentId}
        onOrderClick={onOrderClick}
        orders={todayOrders}
        reps={reps}
        onOrdersChange={handleTodayOrdersChange}
        onRepsChange={setReps}
        onSummaryChange={setCartSummary}
      />
      <section className="team-history-section" aria-labelledby="team-history-title">
        <div className="history-header">
          <div>
            <h2 id="team-history-title">팀 주문 기록 (로컬)</h2>
            <p className="history-description">실제 투썸 결제 완료가 아닌 허다방 주문 기록입니다.</p>
          </div>
          <div className="date-selector">
            <DateInput
              id="history-date"
              label="날짜 선택"
              value={selectedDate}
              onChange={(value) => value && setSelectedDate(value)}
              format="system_date"
              presentation="adaptive-native"
              weekStartsOn="mon"
            />
            <Button label="오늘" variant="secondary" onClick={() => setSelectedDate(today())} />
          </div>
        </div>
        <div className="history-content">
          <section className="individual-section" id="individual-orders-section" aria-labelledby="individual-orders-title">
            <h3 id="individual-orders-title">개인별 주문 내역 ({orderCount})</h3>
            {loading ? <div className="history-inline-empty">주문 기록을 불러오는 중...</div> : groupedOrders.length === 0 ? (
              <div className="history-inline-empty">{ordersUnknown ? '주문 내역을 불러오지 못했습니다. 화면을 새로고침해주세요.' : `${selectedDate}의 주문 내역이 없습니다.`}</div>
            ) : (
              <div className="orders-list">
                {groupedOrders.map((group) => (
                  <article className="person-order-group" key={group.orders[0].teamId || group.teamName}>
                    <h4>{group.teamName} <span>· {group.orders.length}건</span></h4>
                    {group.orders.map((order) => (
                      <div key={order.id} className="order-item">
                        <div className="order-details">
                          <span className="order-menu">{order.menuName}</span>
                          {order.personalOption && <span className="order-option">{order.personalOption}</span>}
                          {order.cartReflectedAt ? (
                            <span className="cart-reflect-badge reflected">{repName(order.cartReflectedBy)} 장바구니 반영 · {new Date(order.cartReflectedAt).toLocaleString('ko-KR')}</span>
                          ) : <span className="cart-reflect-badge">투썸 장바구니 미반영{isToday && order.twosomeMenuCode && !order.variantMenuCd && !order.variantOpts && ' · 옵션 정보가 없어 담기지 않을 수 있습니다. 주문 화면에서 메뉴를 다시 골라주세요'}</span>}
                        </div>
                        <Button
                          className="btn-cancel"
                          label="주문 취소"
                          variant="secondary"
                          size="sm"
                          onClick={() => handleCancelOrder(order)}
                          isDisabled={!isToday}
                          title={!isToday ? '당일 주문만 취소할 수 있습니다' : ''}
                        />
                      </div>
                    ))}
                  </article>
                ))}
              </div>
            )}
            {!loading && !ordersUnknown && unorderedMembers.length > 0 && (
              <div className="unordered-section">
                <h4>미주문 ({unorderedMembers.length}명)</h4>
                <div className="unordered-list">{unorderedMembers.map((member) => <span key={member.id} className="unordered-member">{member.name}</span>)}</div>
              </div>
            )}
          </section>
          <section className="summary-section" id="menu-summary-section" aria-labelledby="menu-summary-title">
            <h3 id="menu-summary-title">메뉴·옵션별 주문 집계</h3>
            {!ordersUnknown && <div className="total-summary">총 <strong>{orders.length}</strong>건</div>}
            {loading ? <div className="history-inline-empty">주문 집계를 불러오는 중...</div> : orders.length === 0 ? (
              <div className="history-inline-empty">{ordersUnknown ? '주문 내역을 불러오지 못해 집계할 수 없습니다.' : '선택한 날짜의 주문 집계가 없습니다.'}</div>
            ) : Object.entries(groupedSummary).map(([category, menuItems]) => (
              <div key={category} className="category-group">
                <div className="category-header">{category}</div>
                {Object.entries(menuItems).map(([menuName, item]) => (
                  <div className="summary-item" key={menuName}>
                    <div className="summary-main">{menuName} × {item.count}</div>
                    {Object.entries(item.options).map(([option, count]) => <div className="summary-option" key={option}>{option} × {count}</div>)}
                  </div>
                ))}
              </div>
            ))}
          </section>
        </div>
      </section>
      <AlertModal isOpen={isAlertOpen} onClose={closeAlert} message={alertConfig.message} title={alertConfig.title} />
      <ConfirmModal isOpen={isConfirmOpen} onClose={closeConfirm} onConfirm={confirmConfig.onConfirm} message={confirmConfig.message} title={confirmConfig.title} />
    </div>
  );
};

export default HistoryPage;
