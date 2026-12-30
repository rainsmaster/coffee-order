import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { CheckboxList, CheckboxListItem } from '@astryxdesign/core/CheckboxList';
import { HStack } from '@astryxdesign/core/HStack';
import { Selector } from '@astryxdesign/core/Selector';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { orderAPI, repAPI, twosomeStoreAPI } from '../services/api';
import AlertModal from './AlertModal';
import Modal from './Modal';
import ConfirmModal from './ConfirmModal';
import RepLoginModal from './RepLoginModal';
import useModal from '../hooks/useModal';
import { isWithinStoreHours as storeIsOpen } from '../utils/storeHours';
import createVisiblePolling from '../utils/polling';
import TwosomeOrderTracker from './TwosomeOrderTracker';

const NO_REPS = [];

const parseCustom = (order) => {
  try {
    return order.cstmInfo ? JSON.parse(order.cstmInfo) : null;
  } catch {
    return null;
  }
};

const hasCustomLine = (item) => item.cstmCnt > 0 || item.cstmAmt > 0;
// 샷 연하게 같은 조정 옵션은 수량을 0으로 저장한다. 금액이 있으면 한 번만 더한다
const customAmount = (order) => (parseCustom(order) || [])
  .reduce((sum, option) => sum + (option.CSTM_ORD_AMT || 0) * (option.CSTM_ORD_CNT || 1), 0);

// 담은 것으로 기록됐지만 장바구니에 없는 주문. 메뉴와 메뉴 옵션은 서버의 OrderCartService 처럼 비교하되,
// 기본 메뉴 코드가 없는 줄은 메뉴 코드로 비교한다.
// 장바구니에는 퍼스널 옵션의 합계 금액과 건수만 와서, 금액까지 같은 줄, 유무만 같은 줄, 메뉴만 같은 줄 순서로 짝을 찾는다.
// 각 단계에서는 나중에 담은 주문부터 맞춘다. 앞선 주문에는 결제했지만 연결하지 못한 주문이 섞일 수 있다.
// 같은 음료를 두 번 담지 않도록, 짝이 애매하면 담긴 것으로 본다. 메뉴나 수량을 읽지 못한 줄이 하나라도 있으면 모두 담긴 것으로 본다.
const findMissing = (orders, items) => {
  if (items.some((item) => !item.menuCd || !(item.qty > 0))) return [];
  const left = items.map((item) => ({ ...item }));
  const isSameKind = (order, item) => hasCustomLine(item) === (parseCustom(order)?.length > 0);
  const hasNoLine = (isSameCustom) => (order) => {
    const line = left.find((item) => item.qty > 0
      && (order.variantMenuCd
        ? order.variantMenuCd === item.menuCd
        : order.twosomeMenuCode === (item.upMenuCd || item.menuCd) && (order.variantOpts || null) === (item.menuOptVal || null))
      && isSameCustom(order, item));
    if (line) line.qty -= 1;
    return !line;
  };
  return [...orders].sort((a, b) => b.cartReflectedAt.localeCompare(a.cartReflectedAt))
    .filter(hasNoLine((order, item) => isSameKind(order, item) && customAmount(order) === (item.cstmAmt || 0)))
    .filter(hasNoLine(isSameKind))
    .filter(hasNoLine(() => true));
};

const LiveCartPanel = ({ departmentId, onOrderClick, orders: externalOrders, reps: externalReps, onOrdersChange, onRepsChange, onSummaryChange }) => {
  const [internalReps, setInternalReps] = useState([]);
  const [selectedRepId, setSelectedRepId] = useState(null);
  const [cartItems, setCartItems] = useState([]);
  const [internalOrders, setInternalOrders] = useState([]);
  const [loading, setLoading] = useState(false);
  const [lastCheckedAt, setLastCheckedAt] = useState(null);
  const [cartError, setCartError] = useState('');
  const [repsFailed, setRepsFailed] = useState(false);
  const [ordersFailed, setOrdersFailed] = useState(false);
  const [loginRep, setLoginRep] = useState(null);
  const [storeOpen, setStoreOpen] = useState(false);
  const [expandedCustom, setExpandedCustom] = useState({});
  const [bulkDialog, setBulkDialog] = useState(null);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [trackerRefreshNonce, setTrackerRefreshNonce] = useState(0);
  const requestSequence = useRef(0);
  const {
    isAlertOpen, alertConfig, showAlert, closeAlert,
    isConfirmOpen, confirmConfig, showConfirm, closeConfirm,
  } = useModal();
  const hasExternalReps = externalReps !== undefined;
  const reps = hasExternalReps ? externalReps ?? NO_REPS : internalReps;
  const hasExternalOrders = externalOrders !== undefined;
  const selectedRep = reps.find((rep) => rep.id === Number(selectedRepId));
  const repId = selectedRep?.id;
  const repStatus = selectedRep?.twosomeStatus;
  const isActive = repStatus === 'ACTIVE';
  // 부서나 대표를 바꾼 뒤 늦게 온 이전 응답을 버리는 데 사용
  const departmentRef = useRef(departmentId);
  departmentRef.current = departmentId;
  const repIdRef = useRef(repId);
  repIdRef.current = repId;
  const orders = externalOrders ?? internalOrders;
  const pendingOrders = orders.filter((order) => order.twosomeMenuCode && !order.cartReflectedAt);
  const reflectedForRep = orders.filter((order) => order.twosomeMenuCode && order.cartReflectedBy === selectedRep?.id);
  const lastReflectedAt = reflectedForRep.map((order) => order.cartReflectedAt).sort().pop();
  const readdableReflectedForRep = reflectedForRep.filter((order) => !order.externalOrderId || order.externalOrderStatus === '80');
  const paymentLinkedForRep = reflectedForRep.filter((order) => order.externalOrderId && order.externalOrderStatus !== '80');

  const loadReps = useCallback(async () => {
    try {
      const list = await repAPI.list(departmentId) || [];
      if (departmentRef.current !== departmentId) return;
      setInternalReps(list);
      onRepsChange?.(list);
      setRepsFailed(false);
    } catch (err) {
      if (departmentRef.current === departmentId) setRepsFailed(true);
    }
  }, [departmentId, onRepsChange]);

  useEffect(() => {
    setSelectedRepId((current) => reps.find((rep) => rep.id === current)?.id
      || reps.find((rep) => rep.twosomeStatus === 'ACTIVE')?.id || reps[0]?.id || null);
  }, [reps]);

  const loadOrders = useCallback(async (signal) => {
    try {
      const nextOrders = await orderAPI.getToday(departmentId, { signal }) || [];
      if (departmentRef.current !== departmentId) return;
      setInternalOrders(nextOrders);
      onOrdersChange?.(nextOrders);
      setOrdersFailed(false);
    } catch (err) {
      if (err.name !== 'AbortError' && departmentRef.current === departmentId) setOrdersFailed(true);
    }
  }, [departmentId, onOrdersChange]);

  // price와 cstmAmt(퍼스널 옵션 합계)는 모두 1개당 금액이다.
  const totalPrice = cartItems.reduce((sum, item) => (
    item.price > 0 ? sum + (item.price + (item.cstmAmt || 0)) * (item.qty || 0) : sum
  ), 0);
  const itemCount = cartItems.reduce((sum, item) => sum + (item.qty || 0), 0);
  const unpricedCount = cartItems.reduce((sum, item) => sum + (item.price > 0 ? 0 : item.qty || 0), 0);
  const cartSummary = cartError || !isActive ? '확인 못 함' : !lastCheckedAt ? '확인 중' : [
    `${itemCount}건`,
    totalPrice > 0 && `${totalPrice.toLocaleString()}원`,
    unpricedCount > 0 && `가격 미확인 ${unpricedCount}건 제외`,
  ].filter(Boolean).join(' · ');

  useEffect(() => {
    onSummaryChange?.(cartSummary);
  }, [cartSummary, onSummaryChange]);

  const loadStoreOpen = useCallback(async () => {
    try {
      const info = await twosomeStoreAPI.getStoreInfo();
      const open = storeIsOpen(info);
      setStoreOpen(open);
      return open;
    } catch (err) {
      setStoreOpen(false);
      return false;
    }
  }, []);

  const loadCart = useCallback(async (rep, silent = false, signal) => {
    if (rep && rep.id !== repIdRef.current) return;
    if (!rep || rep.twosomeStatus !== 'ACTIVE') {
      requestSequence.current += 1;
      setLoading(false);
      setCartItems([]);
      setCartError('');
      setLastCheckedAt(null);
      return;
    }
    const sequence = ++requestSequence.current;
    if (!silent) setLoading(true);
    try {
      const items = await repAPI.repGetCart(rep.id, { signal }) || [];
      if (sequence !== requestSequence.current) return;
      setCartItems(items);
      setCartError(''); // 다시 읽는 동안 빈 장바구니로 보이지 않도록 성공한 뒤에 지운다
      setLastCheckedAt(new Date());
    } catch (err) {
      if (err.name === 'AbortError' || sequence !== requestSequence.current) return;
      setCartItems([]);
      setCartError(err.message === 'TARGET_REP_SESSION_REQUIRED' || err.message === 'TWOSOME_SESSION_EXPIRED'
        ? '대표 투썸 세션이 만료되었습니다. 대표 로그인을 다시 해주세요.'
        : '장바구니 조회에 실패했습니다. 이전 항목을 현재 상태로 표시하지 않습니다.');
      loadReps();
    } finally {
      if (sequence === requestSequence.current) setLoading(false);
    }
  }, [loadReps]);

  useEffect(() => {
    setCartItems([]);
    setLastCheckedAt(null);
    setCartError('');
    setRepsFailed(false);
    setOrdersFailed(false);
    setExpandedCustom({});
    if (!hasExternalReps) loadReps();
    if (!hasExternalOrders) loadOrders();
    loadStoreOpen();
  }, [hasExternalReps, hasExternalOrders, loadReps, loadOrders, loadStoreOpen]);

  useEffect(() => createVisiblePolling(loadStoreOpen, 60000), [loadStoreOpen]);

  useEffect(() => {
    setCartItems([]);
    setLastCheckedAt(null);
    setCartError('');
    setExpandedCustom({});
    setBulkDialog(null); // 이전 대표의 주문을 새 대표 이름으로 보여주지 않는다
    const rep = repId ? { id: repId, twosomeStatus: repStatus } : null;
    loadCart(rep);
    // 선택한 대표가 없거나 연동이 끊겼으면 장바구니 대신 대표 목록을 다시 확인한다
    const stopPolling = createVisiblePolling(async (signal) => {
      await Promise.all([repStatus === 'ACTIVE' ? loadCart(rep, true, signal) : loadReps(), loadOrders(signal)]);
    }, 15000);
    return () => {
      requestSequence.current += 1;
      stopPolling();
    };
  }, [repId, repStatus, loadCart, loadOrders, loadReps]);

  const fetchCustomDetail = async (item) => {
    try {
      return await twosomeStoreAPI.getCartCustomList(item.cartNo, item.cartDtlNo, selectedRep.id);
    } catch (err) {
      showAlert('퍼스널 옵션을 조회하지 못했습니다.');
      return [];
    }
  };

  const toggleCustom = async (item) => {
    const id = `${item.cartNo}-${item.cartDtlNo}`;
    if (expandedCustom[id]) {
      setExpandedCustom((previous) => ({ ...previous, [id]: null }));
      return;
    }
    const details = await fetchCustomDetail(item);
    setExpandedCustom((previous) => ({ ...previous, [id]: details }));
  };

  const changeQuantity = async (item, quantity) => {
    if (quantity < 1 || loading) return;
    setLoading(true);
    try {
      // 수량 변경은 삭제 후 재담기라 0원 퍼스널 옵션도 옮겨야 한다. 조회에 실패하면 바꾸지 않는다.
      const details = await twosomeStoreAPI.getCartCustomList(item.cartNo, item.cartDtlNo, selectedRep.id) || [];
      const cstmInfo = details.map((detail, index) => ({
        CSTM_NUM: index, MENU_CD: item.menuCd, SET_MENU_YN: 'N',
        CSTM_GRP_CD: detail.grpCd || '', TYPE_ADD_CD: detail.typeAddCd || '',
        CSTM_ADD_CD: detail.cstmAddCd || '', TYPE_CHG_CD: detail.typeChgCd || '',
        CSTM_CHG_CD: detail.cstmChgCd || '', CSTM_ORD_CNT: detail.cnt || 0,
        CSTM_ORD_AMT: detail.cnt > 1 ? Math.round((detail.price || 0) / detail.cnt) : (detail.price || 0),
        CSTM_DEPOSIT: 0,
      }));
      await repAPI.repAdjustCartItemQty(item.cartNo, item.cartDtlNo, quantity, cstmInfo, item.qty, selectedRep.id);
      await loadCart(selectedRep);
    } catch (err) {
      showAlert(`수량 변경에 실패했습니다. ${err.detail || '실제 장바구니 수량을 확인해주세요.'}`);
      await loadCart(selectedRep); // 삭제까지만 됐을 수 있어 실제 수량을 다시 읽는다
    } finally {
      setLoading(false);
    }
  };

  const removeItem = async (item) => {
    setLoading(true);
    try {
      await repAPI.repRemoveCartItem(item.cartNo, item.cartDtlNo, selectedRep.id);
      await loadCart(selectedRep);
    } catch (err) {
      showAlert(`항목을 제거하지 못했을 수 있습니다. ${err.detail || '실제 장바구니를 확인해주세요.'}`);
      await loadCart(selectedRep); // 지워지고 응답만 못 받았을 수 있어 실제 항목을 다시 읽는다
    } finally {
      setLoading(false);
    }
  };

  const clearCart = () => {
    if (cartItems.length === 0 || loading) return;
    showConfirm(`${selectedRep.name}의 실제 투썸 장바구니를 모두 비우시겠습니까? 로컬 주문 기록은 유지됩니다.`, async () => {
      setLoading(true);
      try {
        await repAPI.repClearCart(selectedRep.id);
        setExpandedCustom({});
        await loadCart(selectedRep);
        showAlert('실제 투썸 장바구니를 비웠습니다. 로컬 주문 기록은 유지됩니다.');
      } catch (err) {
        showAlert(`장바구니를 모두 비우지 못했을 수 있습니다. ${err.detail || '실제 장바구니를 확인해주세요.'}`);
        await loadCart(selectedRep); // 일부만 지워졌을 수 있어 남은 항목을 다시 읽는다
      } finally {
        setLoading(false);
      }
    });
  };

  // 화면에서 본 담김 시각을 함께 보내, 그사이 담겼거나 바뀌었거나 결제한 주문은 서버가 담지 않게 한다
  const buildItems = (targets) => targets.map((order) => ({
    orderId: order.id, cartReflectedAt: order.cartReflectedAt,
    menuCd: order.twosomeMenuCode, upMenuCd: order.twosomeMenuCode, midCd: order.twosomeMenuMidCd || null, qty: 1,
    variantMenuCd: order.variantMenuCd || null,
    opts: order.variantOpts ? order.variantOpts.split(',').map((value) => value.trim()).filter(Boolean) : null,
    cstmInfo: parseCustom(order),
  }));

  const executeBulkAdd = async (targets, options = {}) => {
    if (bulkLoading || targets.length === 0) return;
    setBulkLoading(true);
    try {
      const open = await loadStoreOpen();
      if (!open) {
        showAlert('매장이 닫혀 있어 팀 주문서만 유지합니다. 개장 후 다시 시도해주세요.');
        return;
      }
      if (options.requireMissing) {
        const missing = findMissing(readdableReflectedForRep, await repAPI.repGetCart(selectedRep.id) || []);
        if (targets.some((target) => !missing.some((order) => order.id === target.id))) {
          await loadCart(selectedRep);
          showAlert('확인하는 사이 장바구니나 주문이 바뀌어 다시 담기를 중단했습니다. 현재 항목을 먼저 확인해주세요.');
          return;
        }
      }
      const result = await repAPI.repAddToCart(selectedRep.id, buildItems(targets));
      const results = Array.isArray(result?.results) ? result.results : [];
      const added = targets.filter((order, index) => results[index]?.success);
      if (added.length > 0) setTrackerRefreshNonce((current) => current + 1);
      await Promise.all([loadCart(selectedRep), loadOrders()]);
      const notes = targets.flatMap((order, index) => results[index]?.success && !results[index].message ? [] : [
        [results[index]?.menuNm || order.menuName || order.twosomeMenuCode, results[index]?.message].filter(Boolean).join(': '),
      ]).join(', ');
      showAlert(`담기 결과: 성공 ${added.length}건, 실패 ${targets.length - added.length}건${notes ? ` (${notes})` : ''}.`);
    } catch (err) {
      showAlert(`일괄 담기를 마치지 못했을 수 있습니다. ${err.detail || '실제 장바구니를 확인해주세요.'}`);
      // 담기고 응답만 못 받았을 수 있어 실제 상태를 다시 읽는다. 새로 담겼으면 결제 추적도 이어진다
      await Promise.all([loadReps(), loadCart(selectedRep), loadOrders()]);
    } finally {
      setBulkLoading(false);
    }
  };

  const missingOrders = lastCheckedAt && !cartError ? findMissing(readdableReflectedForRep, cartItems) : [];
  const readdLabel = `장바구니에 없는 주문 ${missingOrders.length}건 골라 담기`;
  const openReadd = () => setBulkDialog({ readd: true, targets: missingOrders, selected: [] });

  const handleBulkAdd = () => {
    if (!storeOpen) return;
    if (pendingOrders.length === 0) {
      openReadd();
    } else if (readdableReflectedForRep.length > 0) {
      setBulkDialog({ targets: pendingOrders, reflected: readdableReflectedForRep });
    } else {
      executeBulkAdd(pendingOrders);
    }
  };

  return (
    <section id="live-cart-section" className="live-cart-panel" aria-busy={loading} aria-labelledby="live-cart-title">
      <div className="live-cart-card">
        <div className="live-cart-heading">
          <div>
            <h2 id="live-cart-title">실시간 장바구니</h2>
            <p>선택한 대표의 실제 투썸 장바구니입니다.</p>
          </div>
          {isActive && (
            <div className="live-cart-heading-total">
              {!cartError && lastCheckedAt && '총 '}<strong>{cartSummary}</strong>
            </div>
          )}
        </div>
        <div className="live-cart-toolbar">
          <Selector
            label="장바구니 대표"
            value={selectedRepId ? String(selectedRepId) : ''}
            onChange={(value) => setSelectedRepId(Number(value) || null)}
            options={reps.map((rep) => ({
              value: String(rep.id),
              label: `${rep.name} · ${rep.statusReason}`,
              disabled: rep.twosomeStatus !== 'ACTIVE',
            }))}
            placeholder={reps.length > 0 ? '대표 선택' : repsFailed ? '대표 목록 확인 못 함' : externalReps === null ? '대표 목록 확인 중' : '등록된 대표 없음'}
            presentation="adaptive"
            isDisabled={reps.length === 0}
          />
          <Button
            label="지금 새로고침"
            variant="secondary"
            onClick={() => { loadReps(); loadCart(selectedRep); loadOrders(); loadStoreOpen(); }}
            isDisabled={loading}
            isLoading={loading}
          />
        </div>
        {repsFailed && <div className="cart-error-notice">대표 목록을 불러오지 못했습니다. '지금 새로고침'을 눌러 다시 확인해주세요.</div>}
        {reps.length === 0 && !repsFailed && (externalReps === null
          ? <div className="loading">대표 목록 확인 중...</div>
          : <div className="no-data">등록된 대표가 없습니다. 주문 화면에서 본인 팀원을 선택하고 대표로 등록할 수 있습니다.</div>)}
        {selectedRep && !isActive && <div className="cart-status-message"><strong>{selectedRep.name}</strong> · {selectedRep.statusReason}<p>대표로 로그인하면 실시간 장바구니를 조회할 수 있습니다.</p></div>}
        {selectedRep && !isActive && <button className="btn-bulk-add" onClick={() => setLoginRep(selectedRep)}>대표 로그인</button>}
        {!selectedRep && <button className="btn-bulk-add" onClick={onOrderClick}>주문 화면으로 이동</button>}
        {isActive && (
          <>
            <div className="cart-live-status">
              <span>15초마다 자동 확인 · 마지막 확인: {lastCheckedAt ? lastCheckedAt.toLocaleString('ko-KR') : '확인 중'}</span>
              {!storeOpen && <strong>매장 닫힘 · 로컬 주문서만 저장 가능</strong>}
            </div>
            {cartError && <div className="cart-error-notice">{cartError}</div>}
            {!cartError && (
              <div className="summary-section">
                <div className="live-cart-content-heading">
                  <h3>{selectedRep.name}의 실제 투썸 장바구니</h3>
                  {cartItems.length > 0 && <button className="btn-clear-cart" onClick={clearCart} disabled={loading}>전체 비우기</button>}
                </div>
                {loading && cartItems.length === 0 ? <div className="loading">장바구니 확인 중...</div> : cartItems.length === 0 ? (
                  <div className="no-data">현재는 {selectedRep.name}의 장바구니가 비어 있습니다.</div>
                ) : (
                  <ul className="cart-item-list">
                    {cartItems.map((item, index) => {
                      const id = `${item.cartNo}-${item.cartDtlNo}`;
                      const stopped = item.ordStopYn === 'Y' || item.ordAbleYn === 'N' || Boolean(item.notSaleMsg?.trim());
                      return <li className="cart-item" key={`${id}-${index}`}>
                        <div className="cart-item-main">
                          <span className="cart-item-name">{item.menuNm || item.menuCd}</span>
                          {item.optNm && <div className="cart-item-opt">{item.optNm}</div>}
                          {hasCustomLine(item) && <div className="cart-custom-wrap"><button className="cart-custom-toggle" onClick={() => toggleCustom(item)}>퍼스널 옵션 {expandedCustom[id] ? '닫기' : '보기'}{item.cstmAmt > 0 && ` (${item.cstmAmt.toLocaleString()}원)`}</button>{expandedCustom[id] && <ul className="cart-custom-list">{expandedCustom[id].map((detail, detailIndex) => <li key={detailIndex}><span>{detail.name}</span><span>{(detail.price || 0).toLocaleString()}원</span></li>)}</ul>}</div>}
                          <div className="cart-item-badges">{stopped && <span className="cart-badge stopped">판매불가{item.notSaleMsg ? ` · ${item.notSaleMsg}` : ''}</span>}{!stopped && !item.price && <span className="cart-badge unpriced">가격 확인 불가</span>}</div>
                        </div>
                        {item.price > 0 && <span className="cart-item-price">{item.price.toLocaleString()}원</span>}
                        <div className="cart-qty-controls"><button className="cart-qty-btn" onClick={() => changeQuantity(item, item.qty - 1)} disabled={loading || item.qty <= 1} aria-label={`${item.menuNm} 수량 줄이기`}>-</button><span className="cart-qty">{item.qty}</span><button className="cart-qty-btn" onClick={() => changeQuantity(item, item.qty + 1)} disabled={loading} aria-label={`${item.menuNm} 수량 늘리기`}>+</button></div>
                        <button className="btn-remove-cart-item" onClick={() => removeItem(item)} disabled={loading}>제거</button>
                      </li>;
                    })}
                  </ul>
                )}
              </div>
            )}
            <div className="local-cart-section">
              <h3>오늘의 팀 주문서 (로컬)</h3>
              {ordersFailed && <div className="cart-error-notice">오늘의 팀 주문서를 불러오지 못했습니다. 아래 건수는 최신이 아닐 수 있습니다.</div>}
              <p>외부 장바구니와 별도로 저장된 기록입니다. 미반영 {pendingOrders.length}건 · {selectedRep.name}에게 반영됨 {reflectedForRep.length}건{paymentLinkedForRep.length > 0 ? ` · 실제 주문 연결 ${paymentLinkedForRep.length}건` : ''}</p>
              <HStack gap={2} wrap="wrap">
                <Button
                  className="btn-bulk-add"
                  variant="primary"
                  onClick={handleBulkAdd}
                  isDisabled={bulkLoading || !storeOpen || (pendingOrders.length === 0 && missingOrders.length === 0)}
                  isLoading={bulkLoading}
                  title={!storeOpen ? '매장 개장 후 이용할 수 있습니다' : ''}
                  label={pendingOrders.length === 0 && missingOrders.length > 0
                    ? readdLabel
                    : `미반영 주문을 ${selectedRep.name} 장바구니에 일괄 담기`}
                />
                {pendingOrders.length > 0 && missingOrders.length > 0 && (
                  <Button variant="secondary" onClick={openReadd} isDisabled={bulkLoading || !storeOpen} label={readdLabel} />
                )}
              </HStack>
            </div>
          </>
        )}
        <TwosomeOrderTracker
          selectedRep={selectedRep} onNeedLogin={() => setLoginRep(selectedRep)}
          refreshNonce={trackerRefreshNonce} lastReflectedAt={lastReflectedAt}
        />
      </div>
      {loginRep && (
        <RepLoginModal
          rep={loginRep}
          onClose={() => setLoginRep(null)}
          onSuccess={() => {
            setLoginRep(null);
            loadReps();
            setTrackerRefreshNonce((current) => current + 1);
          }}
        />
      )}
      <Modal
        isOpen={Boolean(bulkDialog && selectedRep)}
        onClose={() => setBulkDialog(null)}
        title={bulkDialog?.readd ? '장바구니에 없는 주문 담기' : '이미 담은 항목이 있습니다'}
      >
        {bulkDialog && selectedRep && (bulkDialog.readd ? (
          <VStack gap={3} className="bulk-add-dialog">
            <p>담은 기록은 있지만 지금 {selectedRep.name}의 실제 투썸 장바구니에 없는 주문입니다. 다시 담을 주문만 골라주세요.</p>
            <p><strong>이미 결제한 주문은 고르지 마세요.</strong></p>
            <CheckboxList label="다시 담을 주문" isLabelHidden value={bulkDialog.selected} onChange={(selected) => setBulkDialog({ ...bulkDialog, selected })}>
              {bulkDialog.targets.map((order) => (
                <CheckboxListItem key={order.id} value={String(order.id)} label={<Text>{`${order.menuName} · ${order.teamName}`}</Text>} description={order.personalOption && <Text type="supporting">{order.personalOption}</Text>} />
              ))}
            </CheckboxList>
            <div className="bulk-add-buttons">
              <Button variant="primary" isDisabled={bulkDialog.selected.length === 0} onClick={() => { setBulkDialog(null); executeBulkAdd(bulkDialog.targets.filter((order) => bulkDialog.selected.includes(String(order.id))), { requireMissing: true }); }} label={`장바구니에 ${bulkDialog.selected.length}건 다시 담기`} />
              <Button variant="secondary" onClick={() => setBulkDialog(null)} label="취소" />
            </div>
          </VStack>
        ) : (
          <div className="bulk-add-dialog">
            <p>다음 항목은 이미 {selectedRep.name} 장바구니 담기로 기록되어 있습니다.</p>
            <ul className="bulk-add-reflected-list">{bulkDialog.reflected.map((order) => <li key={order.id}>{order.menuName} · {order.teamName}</li>)}</ul>
            <p>미반영 {bulkDialog.targets.length}건을 담거나, 기존 항목도 한 번 더 담을 수 있습니다.</p>
            <div className="bulk-add-buttons">
              <Button variant="primary" onClick={() => { const targets = bulkDialog.targets; setBulkDialog(null); executeBulkAdd(targets); }} isDisabled={bulkDialog.targets.length === 0} label="미반영 항목만 담기" />
              <Button variant="secondary" onClick={() => { const targets = [...bulkDialog.targets, ...bulkDialog.reflected]; setBulkDialog(null); executeBulkAdd(targets); }} label="기존 항목도 한 번 더 담기" />
              <Button variant="ghost" onClick={() => setBulkDialog(null)} label="취소" />
            </div>
          </div>
        ))}
      </Modal>
      <ConfirmModal isOpen={isConfirmOpen} onClose={closeConfirm} onConfirm={confirmConfig.onConfirm} message={confirmConfig.message} title={confirmConfig.title} />
      <AlertModal isOpen={isAlertOpen} onClose={closeAlert} message={alertConfig.message} title={alertConfig.title} />
    </section>
  );
};

export default LiveCartPanel;
