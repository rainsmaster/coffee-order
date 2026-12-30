import React, { useState, useEffect, useRef } from 'react';
import { Banner } from '@astryxdesign/core/Banner';
import { BottomSheet } from '@astryxdesign/core/BottomSheet';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Icon } from '@astryxdesign/core/Icon';
import { IconButton } from '@astryxdesign/core/IconButton';
import { List, ListItem } from '@astryxdesign/core/List';
import { Selector } from '@astryxdesign/core/Selector';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Text } from '@astryxdesign/core/Text';
import { TextInput } from '@astryxdesign/core/TextInput';
import { ToggleButton, ToggleButtonGroup } from '@astryxdesign/core/ToggleButton';
import { VisuallyHidden } from '@astryxdesign/core/VisuallyHidden';
import { VStack } from '@astryxdesign/core/VStack';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import { teamAPI, orderAPI, twosomeMenuAPI, twosomeStoreAPI, repAPI } from '../services/api';
import { useDepartment } from '../context/DepartmentContext';
import AlertModal from '../components/AlertModal';
import ConfirmModal from '../components/ConfirmModal';
import OrderChangeModal from '../components/OrderChangeModal';
import ReorderModal from '../components/ReorderModal';
import RepSelectModal from '../components/RepSelectModal';
import CustomOptionsPanel from '../components/CustomOptionsPanel';
import MenuThumbnail from '../components/MenuThumbnail';
import Modal from '../components/Modal';
import useModal from '../hooks/useModal';
import { isWithinStoreHours, koreaDateKey } from '../utils/storeHours';
import { needsOptionConfirmation, restoreOptionSelections } from '../utils/reorderOptions';
import createVisiblePolling from '../utils/polling';
import './OrderPage.css';

const MENU_BATCH_SIZE = 12;
// 메뉴 분류를 보여주는 순서. 여기 없는 분류는 맨 뒤에 둔다
const CATEGORY_ORDER = [
  '커피', '음료', '티/티라떼', '디카페인 커피', '아이스크림/빙수', '베이커리', '샌드위치', '샐러드/기타',
  '홀케이크', '피스케이크', '마카롱', '스낵', '카페용품', '원두/티 상품',
];
const categoryRank = (category) => {
  const index = CATEGORY_ORDER.indexOf(category);
  return index === -1 ? CATEGORY_ORDER.length : index;
};

const onlyDigits = (value) => value.replace(/[^0-9]/g, '').slice(0, 6);
const onSubmit = (handler) => (event) => {
  event.preventDefault();
  handler();
};

const OrderPage = ({ onAddTeamMember }) => {
  const { selectedDepartmentId } = useDepartment();
  const [teams, setTeams] = useState([]);
  const [twosomeMenus, setTwosomeMenus] = useState({});
  const [orders, setOrders] = useState([]);
  const [selectedTeam, setSelectedTeam] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedTwosomeMenu, setSelectedTwosomeMenu] = useState('');
  // 서버 기반 옵션 그룹 (메뉴 상세 페이지 파싱 결과) + 선택값 + 변형 코드
  const [menuOptions, setMenuOptions] = useState(null); // {menuCd, parsed, groups:[...]}
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [selectedOpts, setSelectedOpts] = useState({}); // {grpCd: opts}
  const [variantInfo, setVariantInfo] = useState(null); // {variantMenuCd, variantMenuNm, price}
  const [variantLoading, setVariantLoading] = useState(false);
  const [customOptions, setCustomOptions] = useState(null); // 퍼스널 옵션 (수량형+선택형)
  const [customOptionsStatus, setCustomOptionsStatus] = useState('idle');
  const [customOptionsRetry, setCustomOptionsRetry] = useState(0);
  const [selectedCustom, setSelectedCustom] = useState({ qty: {}, choices: {} }); // {qty:{key:수량}, choices:{groupKey:choiceKey}}
  const [customOptionsOpen, setCustomOptionsOpen] = useState(false); // 퍼스널 옵션 아코디언 펼침 여부 (기본 접힘)
  const [availableOpts, setAvailableOpts] = useState({}); // 그룹 의존성 {grpCd: [가능 opts...]} (서버 조회 실패 시 빈 맵=전체 렌더)
  const [variantFailed, setVariantFailed] = useState(false); // true 는 판매하지 않는 조합, 'error' 는 투썸 확인 실패(주문서 저장은 허용)
  const [optionsError, setOptionsError] = useState('');
  const [menuSearchQuery, setMenuSearchQuery] = useState(''); // 메뉴 검색어
  const [visibleMenuCount, setVisibleMenuCount] = useState(MENU_BATCH_SIZE);

  // 주문 변경 모달 상태
  const [isOrderChangeModalOpen, setIsOrderChangeModalOpen] = useState(false);
  const [orderChangeData, setOrderChangeData] = useState(null);

  // 재주문 모달 상태
  const [latestOrder, setLatestOrder] = useState(null);
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuFailed, setMenuFailed] = useState(false);

  // 주문 통합 결과 모달 상태 (주문 저장 + 장바구니 담기)
  const [combinedResult, setCombinedResult] = useState(null); // {cartOutcome: {...}}
  const [isCombinedResultOpen, setIsCombinedResultOpen] = useState(false);
  const [cartNotice, setCartNotice] = useState(''); // 메뉴 변경 시 기존 음료를 장바구니에서 뺀 결과
  const [isCartLoading, setIsCartLoading] = useState(false); // 주문~장바구니 통합 처리 중

  const [, setRepInfo] = useState(null);
  const [isStoreOpen, setIsStoreOpen] = useState(null); // 확인 전이거나 확인하지 못했으면 null
  const [isRepInfoOpen, setIsRepInfoOpen] = useState(false);
  const [repModalMode, setRepModalMode] = useState(null); // 'login' | 'setup' | 'change' | null
  const [repList, setRepList] = useState([]); // GET /api/reps
  const [isRepListReady, setIsRepListReady] = useState(false); // 대표 0명과 아직 읽지 못한 상태를 구분한다
  const [repSelectOpen, setRepSelectOpen] = useState(false);
  const [selectedTargetRepId, setSelectedTargetRepId] = useState(null);
  const [pendingOrder, setPendingOrder] = useState(null);
  const [pendingCartOrder, setPendingCartOrder] = useState(null);
  const [repForm, setRepForm] = useState({ memberId: '', teamMemberId: '', pin: '', newPin: '', newPinConfirm: '', currentPin: '' });
  const [repLoading, setRepLoading] = useState(false);
  const [, setRepTwosomeStatus] = useState('NONE');
  const [repMe, setRepMe] = useState(null); // GET /api/rep/me (twosomeAccount 등)
  const [repTwosomeModal, setRepTwosomeModal] = useState(null); // 'login' | null
  const [repCaptcha, setRepCaptcha] = useState(null); // {contextId, imageBase64}
  const [repCaptchaFailed, setRepCaptchaFailed] = useState(false);
  const [repCaptchaAnswer, setRepCaptchaAnswer] = useState('');
  // 통합 로그인 폼: 아이디(등록 계정 있으면 프리필, 수정 가능) + 패스워드(매번 입력) + 캡차
  const [repTwosomeForm, setRepTwosomeForm] = useState({ loginId: '', loginPwd: '' });


  // 부서나 팀원을 바꾼 뒤 늦게 온 이전 응답을 버리는 데 사용
  const departmentRef = useRef(selectedDepartmentId);
  departmentRef.current = selectedDepartmentId;
  const latestTeamRef = useRef('');

  const menuSentinelRef = useRef(null);
  const pickedMenuRef = useRef(null);
  const pickerRef = useRef(null);
  const isWide = useMediaQuery('(min-width: 1024px)'); // 이 폭부터 옵션을 목록 오른쪽에 고정한다

  // 커스텀 모달 훅
  const {
    isAlertOpen,
    alertConfig,
    showAlert,
    closeAlert,
    isConfirmOpen,
    confirmConfig,
    closeConfirm,
  } = useModal();

  useEffect(() => {
    setVisibleMenuCount(MENU_BATCH_SIZE);
  }, [selectedCategory, menuSearchQuery]);

  // 켜 둔 화면에도 서버가 갱신한 품절과 가격을 반영한다
  useEffect(() => createVisiblePolling(async (signal) => {
    setTwosomeMenus(await twosomeMenuAPI.getAll({ signal }) || {});
    setMenuFailed(false);
  }, 10 * 60 * 1000), []);

  // 데이터 로드 (부서 변경 시 재로드)
  useEffect(() => {
    if (!selectedDepartmentId) return undefined;
    setRepList([]);
    setIsRepListReady(false);
    loadData();
    loadRepList();
    resetOrderForm();

    // 15초마다 주문 목록 자동 새로고침 (폴링)
    return createVisiblePolling((signal) => loadOrders(signal), 15000);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDepartmentId]);

  const loadData = () => {
    setError('');
    setMenuFailed(false);
    setLoading(true);
    setTeams([]);
    setOrders([]);

    teamAPI.getAll(selectedDepartmentId)
      .then((data) => { if (departmentRef.current === selectedDepartmentId) setTeams(data || []); })
      .catch((err) => {
        setError('팀원 정보를 불러오지 못했습니다.');
        console.error(err);
      });

    twosomeMenuAPI.getAll()
      .then((data) => setTwosomeMenus(data || {}))
      .catch((err) => {
        setMenuFailed(true);
        console.error(err);
      })
      .finally(() => setLoading(false));

    orderAPI.getToday(selectedDepartmentId)
      .then((data) => { if (departmentRef.current === selectedDepartmentId) setOrders(data || []); })
      .catch((err) => console.error('주문 목록 초기 조회 실패:', err));
  };

  // 조회에 실패하면 화면의 목록은 그대로 두고 null 을 돌려준다
  const loadOrders = async (signal) => {
    try {
      const ordersData = await orderAPI.getToday(selectedDepartmentId, { signal }) || [];
      if (departmentRef.current === selectedDepartmentId) setOrders(ordersData);
      return ordersData;
    } catch (err) {
      if (err.name !== 'AbortError') console.error('주문 목록 새로고침 실패:', err);
      return null;
    }
  };

  // 조회 실패(null)는 대표 0명과 구분한다
  const loadRepList = async () => {
    try {
      const list = await repAPI.list(selectedDepartmentId) || [];
      if (departmentRef.current !== selectedDepartmentId) return list;
      setRepList(list);
      setIsRepListReady(true);
      setSelectedTargetRepId((current) => {
        const selected = list.find((rep) => rep.id === current && rep.twosomeStatus === 'ACTIVE');
        return selected?.id || list.find((rep) => rep.twosomeStatus === 'ACTIVE')?.id || null;
      });
      return list;
    } catch (err) {
      console.error('대표 목록 조회 실패:', err);
      return null;
    }
  };

  // 팀원 선택 시 최근 주문 조회
  const handleTeamSelect = async (teamId) => {
    setSelectedTeam(teamId);
    setLatestOrder(null);
    latestTeamRef.current = teamId;

    if (teamId) {
      try {
        const latest = await orderAPI.getLatestByTeam(teamId);
        // 오늘 주문이 아닌 경우에만 표시 (오늘 주문이면 이미 주문한 것)
        if (latest && latest.orderDate !== koreaDateKey() && latestTeamRef.current === teamId) {
          setLatestOrder(latest);
        }
      } catch (err) {
        // 404 등 에러는 무시 (최근 주문이 없는 경우)
        console.log('최근 주문 없음');
      }
    }
  };

  const prepareReorderOptions = async (order) => {
    setIsReorderModalOpen(false);
    const entry = Object.entries(twosomeMenus).find(([, menus]) =>
      menus.some((menu) => menu.id === order.twosomeMenuId));
    if (!entry) {
      showAlert('현재 판매 메뉴에서 이전 메뉴를 찾을 수 없습니다. 메뉴를 직접 선택해주세요.');
      return;
    }
    const [category, menus] = entry;
    const menu = menus.find((item) => item.id === order.twosomeMenuId);

    setSelectedCategory(category);
    setMenuSearchQuery('');
    const options = await handleTwosomeMenuSelect(
      menu.id.toString(), menu.menuCd, menu.midCd, order.personalOption);
    if (options === undefined) return;
    if (!options?.parsed) {
      showAlert('이전 주문의 옵션을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.');
      return;
    }
    setLatestOrder(null);
    showAlert('이전 주문에 저장되지 않은 옵션이 있어 현재 메뉴의 옵션을 불러왔습니다. 선택 옵션과 퍼스널 옵션을 확인한 후 주문 버튼을 눌러주세요.');
  };

  const reorderMenu = Object.values(twosomeMenus).flat().find((menu) => menu.id === latestOrder?.twosomeMenuId);
  const reorderNeedsOptions = needsOptionConfirmation(latestOrder, reorderMenu);

  const handleReorderConfirm = async () => {
    if (!latestOrder || !selectedTeam) return;
    if (!reorderMenu && Object.keys(twosomeMenus).length > 0) {
      setIsReorderModalOpen(false);
      showAlert('현재 판매 메뉴에서 이전 메뉴를 찾을 수 없습니다. 메뉴를 직접 선택해주세요.');
      return;
    }
    if (reorderMenu?.salesPsblQty === 0) {
      setIsReorderModalOpen(false);
      showAlert('이전 메뉴는 현재 품절입니다. 다른 메뉴를 선택해주세요.');
      return;
    }
    if (reorderNeedsOptions) {
      await prepareReorderOptions(latestOrder);
      return;
    }
    const orderData = {
      departmentId: selectedDepartmentId,
      teamId: parseInt(selectedTeam, 10),
      twosomeMenuId: latestOrder.twosomeMenuId,
      personalOption: latestOrder.personalOption || null,
      variantMenuCd: latestOrder.variantMenuCd || null,
      variantOpts: latestOrder.variantOpts || null,
      cstmInfo: latestOrder.cstmInfo || null,
    };
    await submitOrder(orderData, latestOrder.menuName);
  };

  // 재주문 버튼 클릭 시 모달 열기
  const handleReorderClick = () => {
    setIsReorderModalOpen(true);
  };

  const getSelectedMenuInfo = () => {
    if (!selectedTwosomeMenu) return null;
    for (const category of Object.values(twosomeMenus)) {
      const menu = category.find(m => m.id.toString() === selectedTwosomeMenu);
      if (menu) return menu;
    }
    return null;
  };

  // 현재 선택된 메뉴 이름 가져오기 (투썸 메뉴 기준)
  const getSelectedMenuName = () => getSelectedMenuInfo()?.menuNm || '';

  // 현재 선택된 팀원 이름 가져오기
  const getSelectedTeamName = () => {
    const team = teams.find(t => t.id.toString() === selectedTeam);
    return team ? team.name : '';
  };

  // 주문하기 (투썸 메뉴 고정)
  const handleOrder = async () => {
    if (!selectedTeam || !selectedTwosomeMenu) {
      showAlert(selectedTwosomeMenu ? '주문자를 먼저 선택해주세요.' : '메뉴를 선택해주세요.');
      return;
    }

    // 메뉴를 고른 뒤 목록이 새로 갱신됐을 수 있다
    const selectedMenu = getSelectedMenuInfo();
    if (!selectedMenu || selectedMenu.salesPsblQty === 0) {
      showAlert('고른 메뉴가 품절됐거나 판매가 끝났습니다. 다른 메뉴를 선택해주세요.');
      return;
    }

    if (optionsLoading) {
      showAlert('옵션 정보를 불러오는 중입니다. 잠시 후 다시 시도해주세요.');
      return;
    }

    if (menuOptions && menuOptions.parsed) {
      const missingGroup = (menuOptions.groups || []).find(
        (group) => group.required && !selectedOpts[group.grpCd]
      );
      if (missingGroup) {
        showAlert(`'${missingGroup.grpNm}' 옵션을 선택해주세요.`);
        return;
      }
      const hasGroups = (menuOptions.groups || []).length > 0;
      if (hasGroups && !isAllGroupsSelected()) {
        showAlert('모든 옵션을 선택해주세요.');
        return;
      }
      if (hasGroups && !variantInfo && variantFailed !== 'error') {
        showAlert(variantFailed
          ? '선택한 옵션 조합은 판매되지 않습니다. 옵션을 다시 선택해주세요.'
          : '옵션 가격을 확인하는 중입니다. 잠시 후 다시 시도해주세요.');
        return;
      }
    }

    const finalOption = [getTwosomeOptionString(), getCustomOptionString()].filter(Boolean).join(' | ');

    await submitOrder({
      departmentId: selectedDepartmentId,
      teamId: parseInt(selectedTeam, 10),
      twosomeMenuId: parseInt(selectedTwosomeMenu, 10),
      personalOption: finalOption || null,
      variantMenuCd: variantInfo?.variantMenuCd ?? null,
      variantOpts: getSelectedOptsList().join(',') || null,
      cstmInfo: customOptions?.hasCustom && variantInfo?.variantMenuCd
        ? (JSON.stringify(buildCartCstmInfo(variantInfo.variantMenuCd)) || null)
        : null,
    }, getSelectedMenuName());
  };

  // 오늘 주문이 이미 있는 사람이면 추가할지 바꿀지 먼저 묻는다. 주문 날짜는 서버가 한국 날짜로 정한다
  const submitOrder = async (orderData, menuName) => {
    setIsCartLoading(true);
    const todayOrders = await loadOrders() || orders; // 다른 기기에서 방금 주문했을 수 있다
    setIsCartLoading(false);
    const existingOrders = todayOrders.filter((order) => order.teamId === orderData.teamId);
    if (existingOrders.length > 0) {
      setOrderChangeData({
        teamName: getSelectedTeamName(),
        existingOrders,
        selectedExistingId: existingOrders[0].id,
        new: { menuName, option: orderData.personalOption },
        newOrderData: orderData,
      });
      setIsReorderModalOpen(false);
      setIsOrderChangeModalOpen(true);
      return;
    }
    await createOrderAndMaybeCart(orderData);
  };

  // 저장하는 동안 창을 먼저 닫으면 1초 넘게 빈 화면이 된다. 저장이 끝나거나 실패한 뒤에 닫는다
  const closeOrderDialogs = () => {
    setIsReorderModalOpen(false);
    setIsOrderChangeModalOpen(false);
    setIsCombinedResultOpen(false);
  };

  // 담을 곳을 확인하는 데도 1초 넘게 걸려 저장됐다는 것부터 알린다
  const showSaved = () => {
    closeOrderDialogs();
    setCombinedResult({ cartOutcome: { type: 'checking' } });
    setIsCombinedResultOpen(true);
  };

  const createOrderAndMaybeCart = async (newOrderData) => {
    setIsCartLoading(true);
    setCartNotice('');
    try {
      const createdOrder = await orderAPI.create(newOrderData);
      showSaved();
      resetSubmittedForm(newOrderData.teamId);
      await prepareCartOutcome(createdOrder);
      loadOrders();
    } catch (err) {
      await loadOrders(); // 저장되고 응답만 못 받았을 수 있어 실제 상태를 다시 읽는다
      closeOrderDialogs();
      showAlert(err.status >= 400 && err.status < 500
        ? err.detail || err.message
        : '주문이 저장됐는지 확인하지 못했습니다. 내역을 확인하고, 주문이 없을 때만 다시 주문해주세요.');
    } finally {
      setIsCartLoading(false);
    }
  };

  const prepareCartOutcome = async (createdOrder) => {
    if (!createdOrder) { // 바꾼 주문이 그사이 목록에서 사라졌거나, 목록을 읽지 못했다(null)
      setCombinedResult({ cartOutcome: { type: createdOrder === null ? 'orders-unknown' : 'no-items' } });
      setIsCombinedResultOpen(true);
      return;
    }
    const storeOpen = await loadStoreOpen();
    if (!storeOpen) {
      setCombinedResult({ cartOutcome: { type: storeOpen === null ? 'store-unknown' : 'store-closed' } });
      setIsCombinedResultOpen(true);
      return;
    }

    const latestReps = await loadRepList();
    if (!latestReps) {
      setCombinedResult({ cartOutcome: { type: 'reps-unknown' } });
      setIsCombinedResultOpen(true);
      return;
    }
    // 누를 때 화면에 로그인 상태로 보인 대표 한 명이면 바로 담고, 다르면 아래에서 대표를 확인받는다
    const [rep] = latestReps;
    if (latestReps.length === 1 && rep.twosomeStatus === 'ACTIVE'
      && repList.some((shown) => shown.id === rep.id && shown.twosomeStatus === 'ACTIVE')) {
      await executeCartForRep(rep, createdOrder);
      return;
    }
    // 아래 창은 지금 화면의 부서를 쓴다. 저장하는 동안 부서를 바꿨으면 다른 부서 대표에게 담기므로 묻지 않는다
    if (departmentRef.current !== selectedDepartmentId) {
      setCombinedResult({ cartOutcome: { type: 'local-only' } });
      setIsCombinedResultOpen(true);
      return;
    }
    if (latestReps.length === 0) {
      setIsCombinedResultOpen(false);
      setPendingCartOrder(createdOrder);
      resetRepForm('', createdOrder.teamId);
      setRepModalMode('setup');
      return;
    }

    if (!latestReps.some(({ twosomeStatus }) => twosomeStatus === 'ACTIVE')) {
      setPendingCartOrder(createdOrder);
      setCombinedResult({ cartOutcome: { type: 'rep-login-required', owner: rep.name, repId: rep.id } });
      setIsCombinedResultOpen(true);
      return;
    }
    setIsCombinedResultOpen(false);
    setPendingOrder(createdOrder);
    setRepSelectOpen(true);
  };

  const executeCartForRep = async (rep, createdOrder) => {
    if (!createdOrder) return;
    setIsCartLoading(true);
    setCombinedResult({ cartOutcome: { type: 'adding', owner: rep.name } });
    try {
      const outcome = await addOrdersToCart(rep.id, [createdOrder]);
      setCombinedResult({ cartOutcome: { ...outcome, owner: rep.name } });
    } catch (err) {
      const expired = err.message === 'TWOSOME_SESSION_EXPIRED' || err.message === 'TARGET_REP_SESSION_REQUIRED';
      if (expired) setPendingCartOrder(createdOrder);
      setCombinedResult({
        cartOutcome: {
          type: expired ? 'rep-login-required' : 'cart-failed',
          owner: rep.name,
          repId: rep.id,
          message: expired
            ? '대표 투썸 세션이 만료되었습니다. 다시 로그인하면 방금 주문을 담을 수 있습니다.'
            : (err.detail || err.message || '장바구니 담기 중 오류가 발생했습니다.'),
        },
      });
    } finally {
      setIsCartLoading(false);
      setIsCombinedResultOpen(true);
    }
  };

  const handleTargetRepConfirm = async (rep) => {
    const order = pendingOrder;
    setRepSelectOpen(false);
    setPendingOrder(null);
    setIsCombinedResultOpen(true); // 투썸 응답까지 몇 초 걸려 진행 중임을 먼저 보여준다
    await executeCartForRep(rep, order);
  };

  const handleTargetRepCancel = () => {
    setRepSelectOpen(false);
    setPendingOrder(null);
    setCombinedResult({ cartOutcome: { type: 'local-only' } });
    setIsCombinedResultOpen(true);
  };

  const handleOrderAddConfirm = () => createOrderAndMaybeCart(orderChangeData.newOrderData);

  const handleOrderChangeConfirm = async (existingOrder) => {
    if (!orderChangeData || !existingOrder) return;
    setIsCartLoading(true);
    try {
      const { newOrderData } = orderChangeData;
      const updated = await orderAPI.update(existingOrder.id, {
        team: { id: existingOrder.teamId },
        menuType: 'TWOSOME',
        twosomeMenu: { id: newOrderData.twosomeMenuId },
        personalOption: newOrderData.personalOption,
        orderDate: existingOrder.orderDate,
        variantMenuCd: newOrderData.variantMenuCd,
        variantOpts: newOrderData.variantOpts,
        cstmInfo: newOrderData.cstmInfo,
      });
      setCartNotice(updated?.cartNotice || '');
      showSaved();
      resetSubmittedForm(existingOrder.teamId);
      const freshOrders = await loadOrders();
      await prepareCartOutcome(freshOrders && freshOrders.find((order) => order.id === existingOrder.id));
    } catch (err) {
      await loadOrders(); // 처리되고 응답만 못 받았을 수 있어 실제 상태를 다시 읽는다
      closeOrderDialogs();
      showAlert(err.status >= 400 && err.status < 500
        ? err.message // 이미 취소한 주문처럼 서버가 바꾸지 않고 거절한 경우
        : '주문 변경 결과를 확인하지 못했습니다. 주문 내역과 실제 장바구니를 확인해주세요.');
    } finally {
      setIsCartLoading(false);
    }
  };

  // 주문 폼 초기화
  const resetOrderForm = () => {
    setSelectedTeam('');
    setLatestOrder(null);
    latestTeamRef.current = '';
    setSelectedCategory('');
    clearMenu();
    setSelectedOpts({});
    setVariantInfo(null);
    setVariantFailed(false);
    setCustomOptions(null);
    setSelectedCustom({ qty: {}, choices: {} });
    setCustomOptionsOpen(false);
    setAvailableOpts({});
    setOptionsError('');
  };

  // 저장하는 동안 다음 사람을 고르기 시작했으면 그대로 둔다
  const resetSubmittedForm = (teamId) => {
    if (latestTeamRef.current === String(teamId)) resetOrderForm();
  };

  // 창을 닫거나 주문 폼을 비울 때 고른 메뉴와 옵션 목록을 비운다. 고른 옵션 값은 다음 메뉴를 고를 때 초기화된다
  const clearMenu = () => {
    optionRequestRef.current += 1; // 늦게 온 옵션 응답을 버린다
    setSelectedTwosomeMenu('');
    setMenuOptions(null);
    setOptionsLoading(false);
  };

  const normalizeMenuSearchText = (value) => value.toLowerCase().replace(/\s/g, '')
    .replaceAll('\uCE78\uB178', '\uCE74\uB178')
    .replaceAll('\uCE78\uD638', '\uCE74\uB178')
    .replaceAll('라테', '라떼');

  // 검색된 메뉴 목록 (투썸 모드 전용)
  const getSearchedMenus = () => {
    const menus = Object.entries(twosomeMenus).flatMap(([category, menuList]) => menuList.map((menu) => ({ ...menu, category })));
    const search = (words) => menus.filter((menu) => words.every((word) => normalizeMenuSearchText(menu.menuNm).includes(normalizeMenuSearchText(word))));
    const found = search([menuSearchQuery]);
    // 온도는 메뉴 이름이 아니라 옵션이다. 검색어 그대로 없을 때만 온도를 빼고 낱말마다 찾는다
    const words = menuSearchQuery.replace(/아이스(?!크림)|핫/g, ' ').split(/\s+/).filter(Boolean);
    return found.length > 0 || words.length === 0 ? found : search(words);
  };

  const categories = Object.keys(twosomeMenus).sort((a, b) => categoryRank(a) - categoryRank(b));
  const currentCategory = twosomeMenus[selectedCategory] ? selectedCategory : categories[0] || '';
  const isSearching = Boolean(menuSearchQuery.trim());
  const visibleMenus = isSearching ? getSearchedMenus() : twosomeMenus[currentCategory] || [];
  const hasMoreMenus = !loading && visibleMenus.length > visibleMenuCount; // 목록을 그린 뒤에 스크롤 감지를 붙인다
  // 검색어 그대로인 이름이 없으면 온도를 빼고 찾은 결과다. 기본값이 핫인 메뉴를 아이스로 알고 담지 않게 알린다
  const isTemperatureIgnored = /아이스(?!크림)|핫/.test(menuSearchQuery) && visibleMenus.length > 0
    && !normalizeMenuSearchText(visibleMenus[0].menuNm).includes(normalizeMenuSearchText(menuSearchQuery));

  useEffect(() => {
    if (!hasMoreMenus) return undefined;
    const target = menuSentinelRef.current;
    if (!target) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setVisibleMenuCount(visibleMenus.length);
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisibleMenuCount((count) => Math.min(count + MENU_BATCH_SIZE, visibleMenus.length));
      }
    }, { rootMargin: '160px 0px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [hasMoreMenus, visibleMenuCount, visibleMenus.length]);

  // 투썸 메뉴 줄 클릭. 품절(판매가능수량 0)이면 안내 후 차단
  const handleTwosomeMenuCardClick = (menu) => {
    if (menu.salesPsblQty === 0) {
      showAlert('해당 메뉴는 품절입니다. 다른 메뉴를 선택해주세요.');
      return;
    }
    handleTwosomeMenuSelect(menu.id.toString(), menu.menuCd, menu.midCd);
  };

  // 투썸 메뉴 선택 시 서버 기반 옵션 그룹 로드 (기본값 미리 선택).
  // 조회에 실패하면 null, 읽지 못한 옵션이면 parsed 가 false 인 응답,
  // 기다리는 사이 창을 닫았거나 다른 메뉴나 부서를 골랐으면 undefined 를 돌려준다
  const optionRequestRef = useRef(0);
  const savedOptionRef = useRef(''); // 다시 시도할 때도 이전 주문의 옵션을 되살린다
  const handleTwosomeMenuSelect = async (menuId, menuCd, midCd = null, savedOptionText = '') => {
    const request = ++optionRequestRef.current;
    savedOptionRef.current = savedOptionText;
    setSelectedTwosomeMenu(menuId);
    setMenuOptions(null);
    setOptionsLoading(true);
    setSelectedOpts({});
    setVariantInfo(null);
    setVariantFailed(false);
    setCustomOptions(null);
    setSelectedCustom({ qty: {}, choices: {} });
    setCustomOptionsOpen(false);
    setAvailableOpts({});
    setOptionsError('');

    if (!menuCd) {
      setOptionsLoading(false);
      return null;
    }
    try {
      const options = await twosomeStoreAPI.getMenuOptions(menuCd, midCd);
      if (request !== optionRequestRef.current) return undefined;
      if (!options) return null;
      if (!options.parsed) {
        setMenuOptions(options);
        setOptionsError(options.message || '옵션 정보를 파싱하지 못했습니다.');
        return options;
      }
      setMenuOptions(options);
      setSelectedOpts(restoreOptionSelections(options, savedOptionText));
      return options;
    } catch (err) {
      if (request !== optionRequestRef.current) return undefined;
      setOptionsError('옵션을 불러오지 못했습니다. 다시 시도해주세요.');
      return null;
    } finally {
      if (request === optionRequestRef.current) setOptionsLoading(false);
    }
  };

  // 그룹 내 선택된 옵션 객체
  const getSelectedOption = (group) => {
    const opts = selectedOpts[group.grpCd];
    return (group.options || []).find((o) => o.opts === opts) || null;
  };

  // 모든 그룹 선택 완료 여부
  const isAllGroupsSelected = () => {
    if (!menuOptions?.parsed || !menuOptions.groups) return false;
    return menuOptions.groups.every((group) => selectedOpts[group.grpCd]);
  };

  // 그룹 순서대로 선택된 opts 배열
  const getSelectedOptsList = () =>
    (menuOptions?.groups || [])
      .map((group) => selectedOpts[group.grpCd])
      .filter(Boolean);

  // 선택 옵션 표시 문자열 ("핫 | 라지 | ..." 형태)
  const getTwosomeOptionString = () => {
    if (!menuOptions || !menuOptions.groups) return '';
    return menuOptions.groups
      .map((group) => getSelectedOption(group)?.optNm)
      .filter(Boolean)
      .join(' | ');
  };

  // 그룹 의존성: 선택 변경 시 미선택 그룹의 가능 선택지를 서버에서 조회 (예: 핫이면 맥스 미제공)
  useEffect(() => {
    if (!menuOptions || !menuOptions.parsed || !menuOptions.groups || menuOptions.groups.length === 0) {
      setAvailableOpts({});
      return undefined;
    }
    const selectedList = [];
    const selectedGrps = [];
    let firstUnselected = menuOptions.groups.length;
    menuOptions.groups.forEach((group, idx) => {
      const opt = selectedOpts[group.grpCd];
      if (opt) {
        selectedList.push(opt);
        selectedGrps.push(group.grpCd);
      } else if (firstUnselected === menuOptions.groups.length) {
        firstUnselected = idx;
      }
    });
    // 모두 선택 완료면 변형 조회가 최종 검증 — 의존성 조회 불필요
    if (firstUnselected === menuOptions.groups.length) {
      setAvailableOpts({});
      return undefined;
    }
    let cancelled = false;
    const fetchAvailable = async () => {
      try {
        const result = await twosomeStoreAPI.getAvailableOptions(
          menuOptions.menuCd, selectedList, selectedGrps);
        if (cancelled) return;
        const map = {};
        for (const item of result || []) {
          (map[item.OPT_GRP_CD] = map[item.OPT_GRP_CD] || []).push(item.OPTS);
        }
        setAvailableOpts(map);
        // 미선택 그룹 중 서버가 불가능하다고 알려준 선택이 남아있으면
        // 기본값(가능한 것) → 가능한 첫 옵션 → 빈 값 순으로 교정 (연쇄는 effect 재실행으로 처리)
        const cleaned = { ...selectedOpts };
        let dirty = false;
        menuOptions.groups.slice(firstUnselected).forEach((group) => {
          const sel = cleaned[group.grpCd];
          if (sel && map[group.grpCd] && !map[group.grpCd].includes(sel)) {
            cleaned[group.grpCd] = resolveAutoSelectOpt(group, cleaned, map[group.grpCd]);
            dirty = true;
          }
        });
        if (dirty) setSelectedOpts(cleaned);
      } catch (err) {
        if (!cancelled) setAvailableOpts({}); // 실패 시 전체 렌더 + KNOWN invalid 방어로 폴리백
      }
    };
    fetchAvailable();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOpts, menuOptions]);

  // KNOWN invalid 판정 (실측 확인): 핫 음료(010H) + 맥스 사이즈(020M)는 서버 미판매
  // (menuOptListAjax 응답에 020M 없음, resolve-variant도 변형코드 미반환)
  const isKnownInvalidOpt = (grpCd, opt, optsMap) =>
    grpCd === '020' && opt === '020M' && optsMap && optsMap['010'] === '010H';

  // 그룹의 자동 선택값: 기본값(defaultOpt) 중 KNOWN invalid가 아닌 것.
  // 기본값이 없는 그룹(컵 선택 등)은 자동 선택하지 않음(기존 예외 규칙 존중).
  // 기본값이 불가능하면(서버 목록 기준) 가능한 다음 옵션, 둘 다 없으면 빈 값.
  const resolveAutoSelectOpt = (group, optsMap, availList) => {
    const options = group.options || [];
    const hasDefault = options.some((o) => o.defaultOpt);
    if (!hasDefault) return undefined;
    const candidates = availList ? options.filter((o) => availList.includes(o.opts)) : options;
    const def = candidates.find((o) => o.defaultOpt && !isKnownInvalidOpt(group.grpCd, o.opts, optsMap));
    if (def) return def.opts;
    const first = candidates.find((o) => !isKnownInvalidOpt(group.grpCd, o.opts, optsMap));
    return first ? first.opts : undefined;
  };

  // 그룹별 렌더 가능 선택지 — 서버 의존성 목록 적용, 실패 시 KNOWN invalid만 차단
  const getVisibleOptions = (group) => {
    let options = group.options || [];
    const avail = availableOpts[group.grpCd];
    if (avail) {
      options = options.filter((o) => avail.includes(o.opts));
    }
    return options.filter((o) => !isKnownInvalidOpt(group.grpCd, o.opts, selectedOpts));
  };

  // 모든 그룹 선택 완료 시 변형 코드 조회 → 예상 가격, 이어서 퍼스널 옵션 조회
  useEffect(() => {
    if (!menuOptions || !menuOptions.parsed || !isAllGroupsSelected()) {
      setVariantInfo(null);
      setVariantLoading(false);
      setVariantFailed(false);
      setCustomOptions(null);
      setCustomOptionsStatus('idle');
      setSelectedCustom({ qty: {}, choices: {} });
      setCustomOptionsOpen(false);
      return undefined;
    }
    let cancelled = false;
    setVariantLoading(true);
    setVariantFailed(false);
    setCustomOptions(null);
    setCustomOptionsStatus('loading');
    const hasGroups = (menuOptions.groups || []).length > 0;
    const fetchVariant = async () => {
      let result;
      try {
        if (hasGroups) {
          result = await twosomeStoreAPI.resolveVariant(menuOptions.menuCd, getSelectedOptsList());
        } else {
          const selectedMenu = getSelectedMenuInfo();
          result = {
            variantMenuCd: selectedMenu?.defaultMenuCd || menuOptions.menuCd,
            variantMenuNm: selectedMenu?.menuNm || '',
            price: selectedMenu?.saleAmt ?? null,
          };
        }
      } catch (err) {
        if (!cancelled) {
          setVariantInfo(null);
          setVariantLoading(false);
          setVariantFailed('error'); // 판매하지 않는 조합(true)과 달리 주문서 저장은 막지 않는다
          setCustomOptions(null);
          setCustomOptionsStatus('idle');
          setCustomOptionsOpen(false);
        }
        return;
      }
      if (cancelled) return;
      if (!result || !result.variantMenuCd || (hasGroups && (result.price == null || result.price <= 0))) {
        setVariantInfo(null);
        setVariantLoading(false);
        setVariantFailed(true);
        setCustomOptions(null);
        setCustomOptionsStatus('idle');
        return;
      }
      setVariantLoading(false);
      setVariantFailed(false);
      setVariantInfo(result);
      setSelectedCustom({ qty: {}, choices: {} });
      setCustomOptionsOpen(false);
      setCustomOptions(null);
      try {
        const custom = await twosomeStoreAPI.getMenuCustomOptions(result.variantMenuCd);
        if (cancelled) return;
        setCustomOptions(custom || null);
        setCustomOptionsStatus(custom?.hasCustom ? 'success' : 'empty');
      } catch (err) {
        if (cancelled) return;
        setCustomOptions(null);
        setCustomOptionsStatus('error');
      }
    };
    fetchVariant();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedOpts, menuOptions, customOptionsRetry, selectedTwosomeMenu]);

  // 선택한 퍼스널 옵션을 cartCstmInfo 배열로 변환 (투썸 원문 필드명)
  const buildCartCstmInfo = (variantMenuCd) => {
    const result = [];
    let num = 0;
    if (!customOptions) return result;
    for (const item of customOptions.qtyItems || []) {
      const qty = selectedCustom.qty[item.key] || 0;
      if (qty > 0) {
        result.push({
          CSTM_NUM: num++,
          MENU_CD: variantMenuCd,
          SET_MENU_YN: 'N',
          CSTM_GRP_CD: item.grpCd || '',
          TYPE_ADD_CD: item.typeAddCd || '',
          CSTM_ADD_CD: item.cstmAddCd || '',
          TYPE_CHG_CD: item.typeChgCd || '',
          CSTM_CHG_CD: item.cstmChgCd || '',
          CSTM_ORD_CNT: qty,
          CSTM_ORD_AMT: item.unitPrice || 0,
          CSTM_DEPOSIT: item.deposit || 0,
        });
      }
    }
    for (const group of customOptions.choiceGroups || []) {
      const choiceKey = selectedCustom.choices[group.groupKey];
      if (!choiceKey) continue;
      const choice = (group.choices || []).find((c) => c.choiceKey === choiceKey);
      if (!choice) continue;
      result.push({
        CSTM_NUM: num++,
        MENU_CD: variantMenuCd,
        SET_MENU_YN: 'N',
        CSTM_GRP_CD: choice.grpCd || '',
        TYPE_ADD_CD: choice.typeAddCd || '',
        CSTM_ADD_CD: choice.cstmAddCd || '',
        TYPE_CHG_CD: choice.typeChgCd || '',
        CSTM_CHG_CD: choice.cstmChgCd || '',
        // 투썸 규칙: 조정(chgYn=Y)이면 0, 추가면 1
        CSTM_ORD_CNT: choice.chgYn === 'Y' ? 0 : 1,
        CSTM_ORD_AMT: choice.price || 0,
        CSTM_DEPOSIT: choice.deposit || 0,
      });
    }
    return result;
  };

  // 퍼스널 옵션 추가 금액 합계
  const getCustomTotalPrice = () => {
    if (!customOptions) return 0;
    let total = 0;
    for (const item of customOptions.qtyItems || []) {
      total += (item.unitPrice || 0) * (selectedCustom.qty[item.key] || 0);
    }
    for (const group of customOptions.choiceGroups || []) {
      const choiceKey = selectedCustom.choices[group.groupKey];
      const choice = choiceKey && (group.choices || []).find((c) => c.choiceKey === choiceKey);
      if (choice) total += choice.price || 0;
    }
    return total;
  };

  // 퍼스널 옵션 헤더 요약 ('첫 선택 외 N건', 1건이면 '외 N건' 생략)
  const getCustomSummaryText = () => {
    const str = getCustomOptionString();
    if (!str) return null;
    const parts = str.split(', ');
    return parts.length > 1 ? `${parts[0]} 외 ${parts.length - 1}건` : parts[0];
  };

  // 퍼스널 옵션 선택 표시 문자열 (개인 주문 옵션 텍스트에 합산)
  const getCustomOptionString = () => {
    if (!customOptions) return '';
    const parts = [];
    for (const item of customOptions.qtyItems || []) {
      const qty = selectedCustom.qty[item.key] || 0;
      if (qty > 0) parts.push(`${item.name} +${qty}`);
    }
    for (const group of customOptions.choiceGroups || []) {
      const choiceKey = selectedCustom.choices[group.groupKey];
      const choice = choiceKey && (group.choices || []).find((c) => c.choiceKey === choiceKey);
      if (choice) parts.push(`${group.name} ${choice.label}`);
    }
    return parts.join(', ');
  };

  const findMidCdByOrder = (order) => {
    if (order.twosomeMenuMidCd) return order.twosomeMenuMidCd;
    for (const menuList of Object.values(twosomeMenus)) {
      const menu = menuList.find(m => order.twosomeMenuId
        ? m.id === order.twosomeMenuId
        : m.menuCd === order.twosomeMenuCode);
      if (menu) return menu.midCd;
    }
    return null;
  };

  const addOrdersToCart = async (targetRepMemberId, targetOrders) => {
    const items = targetOrders
      .filter((order) => order.menuType === 'TWOSOME' && order.twosomeMenuCode)
      .map((order) => ({
        orderId: order.id,
        menuCd: order.twosomeMenuCode,
        upMenuCd: order.twosomeMenuCode,
        midCd: findMidCdByOrder(order),
        qty: 1,
        opts: order.variantOpts ? order.variantOpts.split(',').map((option) => option.trim()).filter(Boolean) : null,
        variantMenuCd: order.variantMenuCd || null,
        cstmInfo: order.cstmInfo ? JSON.parse(order.cstmInfo) : null,
      }));
    if (items.length === 0) return { type: 'no-items' };
    const result = await repAPI.repAddToCart(targetRepMemberId, items);
    return { type: 'cart', result };
  };

  // ==================== 팀 대표 로그인 (1단계) ====================

  const detectOrderCartMode = async () => {
    if (localStorage.getItem('repToken')) {
      try {
        const repSession = await repAPI.twosomeSession();
        if (repSession.status === 'ACTIVE') {
          const me = await repAPI.me();
          setRepMe(me);
          setRepInfo({ id: me.id, name: me.name, teamName: me.teamName });
          setRepTwosomeStatus('ACTIVE');
          return 'rep';
        }
      } catch (err) {
        // 대표 세션이 없으면 로컬 주문만 진행한다.
      }
    }
    setRepTwosomeStatus('NONE');
    return null;
  };

  // 매장 정보는 대표 로그인 여부와 무관하게 조회한다. 주문 직후 확인하지 못하면(null) 장바구니에 담지 않는다
  const loadStoreOpen = async () => {
    try {
      const open = isWithinStoreHours(await twosomeStoreAPI.getStoreInfo());
      setIsStoreOpen(open);
      return open;
    } catch (err) {
      setIsStoreOpen(null);
      return null;
    }
  };

  // 문 열기 전부터 켜 둔 화면이 계속 닫힘으로 보이지 않게 한다
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => createVisiblePolling(loadStoreOpen, 60000), []);

  useEffect(() => {
    const initializeOrderModeAndStore = async () => {
      const storeRequest = loadStoreOpen();
      if (!localStorage.getItem('repToken')) {
        setRepTwosomeStatus('NONE');
        await storeRequest;
        return;
      }
      try {
        const [me, session] = await Promise.all([repAPI.me(), repAPI.twosomeSession()]);
        setRepMe(me);
        setRepInfo({ id: me.id, name: me.name, teamName: me.teamName });
        setRepTwosomeStatus(session?.status || 'NONE');
      } catch (err) {
        if (err.message === 'AUTH_FAILED') localStorage.removeItem('repToken');
        setRepTwosomeStatus('NONE');
      }
      await storeRequest;
    };
    initializeOrderModeAndStore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ==================== 대표 투썸 계정 / 로그인 ====================

  const requestRepCaptcha = async () => {
    setRepCaptcha(null); // 새 그림이 오기 전에 옛 숫자를 입력하지 않게 한다
    setRepCaptchaAnswer('');
    setRepCaptchaFailed(false);
    try {
      setRepCaptcha(await repAPI.twosomeCaptcha());
    } catch (err) {
      setRepCaptchaFailed(true); // 로그인 실패 사유를 덮지 않도록 알림 창 대신 그림 자리에 보여준다
    }
  };

  const openRepTwosomeLoginModal = (account = null) => {
    setRepTwosomeForm({ loginId: account?.twosomeId || repMe?.twosomeId || '', loginPwd: '' });
    setRepTwosomeModal('login');
    requestRepCaptcha();
  };

  const resumePendingCart = async (rep) => {
    if (!pendingCartOrder || !rep) return;
    const order = pendingCartOrder;
    setPendingCartOrder(null);
    setPendingOrder(null);
    setIsCombinedResultOpen(true);
    await executeCartForRep({ ...rep, twosomeStatus: 'ACTIVE' }, order);
  };

  const handleCombinedLogin = async () => {
    setIsCombinedResultOpen(false);
    if (repList.length === 0) {
      resetRepForm();
      setRepModalMode('setup');
      return;
    }
    await openRepLoginModal(combinedResult?.cartOutcome?.repId);
  };

  const completeRepLogin = async (result) => {
    localStorage.setItem('repToken', result.token);
    const me = await repAPI.me();
    setRepMe(me);
    setRepInfo({ id: me.id, name: me.name, teamName: me.teamName });
    closeRepModal();
    const session = await repAPI.twosomeSession();
    setRepTwosomeStatus(session.status || 'NONE');
    await loadRepList();
    if (session.status === 'ACTIVE') {
      await detectOrderCartMode();
      await resumePendingCart({ id: me.id, name: me.name });
    } else {
      openRepTwosomeLoginModal(me);
    }
  };

  // 통합 로그인 폼 제출: 아이디/패스워드+캡차 → 서버가 로그인 후 계정 저장
  const handleRepTwosomeLogin = async () => {
    if (!repTwosomeForm.loginId.trim() || !repTwosomeForm.loginPwd) {
      showAlert('투썸 아이디와 패스워드를 입력해주세요.');
      return;
    }
    if (!repCaptcha || !repCaptchaAnswer) {
      showAlert('캡차 숫자를 입력해주세요.');
      return;
    }
    setRepLoading(true);
    try {
      const result = await repAPI.twosomeLogin(
        repCaptcha.contextId, repCaptchaAnswer,
        repTwosomeForm.loginId.trim(), repTwosomeForm.loginPwd);
      if (result.status === 'SUCCESS') {
        setRepTwosomeStatus('ACTIVE');
        setRepTwosomeModal(null);
        setRepCaptcha(null);
        const me = await repAPI.me();
        setRepMe(me);
        setRepInfo({ id: me.id, name: me.name, teamName: me.teamName });
        await detectOrderCartMode();
        await loadStoreOpen();
        await loadRepList();
        await resumePendingCart({ id: me.id, name: me.name });
        if (!pendingCartOrder) showAlert('투썸 로그인되었습니다.');
      } else {
        showAlert(result.message || '투썸 로그인에 실패했습니다.');
        requestRepCaptcha();
      }
    } catch (err) {
      showAlert(err.detail || err.message || '투썸 로그인에 실패했습니다.');
      requestRepCaptcha();
    } finally {
      setRepLoading(false);
    }
  };

  const resetRepForm = (memberId = '', teamMemberId = '') => {
    setRepForm({ memberId: memberId ? String(memberId) : '', teamMemberId: teamMemberId ? String(teamMemberId) : '', pin: '', newPin: '', newPinConfirm: '', currentPin: '' });
  };

  const openRepLoginModal = async (preferredMemberId = null) => {
    resetRepForm(preferredMemberId);
    setRepModalMode('login');
    const list = await loadRepList();
    setRepForm((form) => ({ ...form, memberId: form.memberId || String(list?.[0]?.id || '') }));
  };

  const closeRepModal = () => {
    setRepModalMode(null);
    resetRepForm();
  };

  const closeRepTwosomeModal = () => {
    setRepTwosomeModal(null);
    setRepCaptcha(null);
  };

  // 이 기기의 대표 로그인만 지운다. 투썸 연동은 유지된다
  const handleRepLogout = () => {
    localStorage.removeItem('repToken');
    setRepMe(null);
    showAlert('대표 로그아웃되었습니다. 투썸 연동은 유지됩니다.');
  };

  const handleRepLogin = async () => {
    if (!repForm.memberId || !repForm.pin) {
      showAlert('대표와 PIN을 입력해주세요.');
      return;
    }
    setRepLoading(true);
    try {
      const result = await repAPI.login(parseInt(repForm.memberId, 10), repForm.pin);
      await completeRepLogin(result);
    } catch (err) {
      if (err.message === 'PIN_NOT_SET') {
        showAlert('대표 등록에서 본인 팀원을 선택하고 PIN을 생성해주세요.');
        resetRepForm();
        setRepModalMode('setup');
      } else {
        showAlert(err.detail || err.message || '로그인에 실패했습니다.');
      }
    } finally {
      setRepLoading(false);
    }
  };

  const handleRepPinSetup = async () => {
    if (!repForm.teamMemberId) {
      showAlert('본인 팀원을 선택해주세요.');
      return;
    }
    if (!/^\d{6}$/.test(repForm.newPin)) {
      showAlert('PIN은 숫자 6자리여야 합니다.');
      return;
    }
    if (repForm.newPin !== repForm.newPinConfirm) {
      showAlert('새 PIN이 서로 일치하지 않습니다.');
      return;
    }
    setRepLoading(true);
    try {
      const result = await repAPI.register(parseInt(repForm.teamMemberId, 10), repForm.newPin);
      await completeRepLogin(result);
    } catch (err) {
      showAlert(err.detail || err.message || '대표 등록에 실패했습니다.');
    } finally {
      setRepLoading(false);
    }
  };

  const handleRepPinChange = async () => {
    if (!repForm.currentPin || !repForm.newPin) {
      showAlert('현재 PIN과 새 PIN을 입력해주세요.');
      return;
    }
    if (!/^\d{6}$/.test(repForm.newPin)) {
      showAlert('PIN은 숫자 6자리여야 합니다.');
      return;
    }
    if (repForm.newPin !== repForm.newPinConfirm) {
      showAlert('새 PIN이 서로 일치하지 않습니다.');
      return;
    }
    setRepLoading(true);
    try {
      await repAPI.changePin(repForm.currentPin, repForm.newPin);
      showAlert('PIN이 변경되었습니다.');
      closeRepModal();
    } catch (err) {
      showAlert(err.detail || err.message || 'PIN 변경에 실패했습니다.');
    } finally {
      setRepLoading(false);
    }
  };

  const activeReps = repList.filter((rep) => rep.twosomeStatus === 'ACTIVE');
  // 화면이 아는 매장 상태와 대표 목록으로 담길 곳을 미리 알려 준다. 누르면 prepareCartOutcome 이 다시 확인한다
  const [orderLabel, orderDestination] = isStoreOpen === false
    ? ['주문서에 담기', '매장이 닫혀 있어 팀 주문서에만 저장됩니다']
    : isStoreOpen === null || !isRepListReady
      ? ['주문하기', '팀 주문서에 저장하고, 담을 수 있으면 장바구니에도 담습니다']
      : activeReps.length === 0
        ? ['주문서에 담기', '로그인한 대표가 없어 팀 주문서에 먼저 저장합니다']
        : repList.length === 1
          ? ['장바구니에 담기', `${activeReps[0].name} 대표의 투썸 장바구니에 담깁니다`]
          : ['장바구니에 담기', '담을 대표는 다음 단계에서 고릅니다'];

  const needsOptions = (menuOptions?.groups || []).length > 0 && !isAllGroupsSelected();
  const isPriceLoading = optionsLoading || variantLoading
    || (isAllGroupsSelected() && !variantInfo && !variantFailed);
  const pickerNotice = optionsError || (variantFailed === 'error'
    ? '투썸에서 가격을 확인하지 못했습니다. 주문서에 저장해 두면 장바구니에 담을 때 다시 확인합니다.'
    : variantFailed ? '선택한 옵션 조합은 판매되지 않습니다. 옵션을 다시 선택해주세요.' : '');
  const customSummary = getCustomSummaryText();
  const hasCustom = customOptionsStatus === 'success' && variantInfo && customOptions?.hasCustom;

  // 결과 창의 장바구니 줄
  const cartOutcome = combinedResult?.cartOutcome;
  const [cartItem] = cartOutcome?.result?.results || [];
  const isCartDone = cartOutcome?.type === 'cart' && cartOutcome.result.failed === 0;
  const isCartFailed = cartOutcome?.type === 'cart-failed' || (cartOutcome?.type === 'cart' && !isCartDone);
  const isRepLoginNeeded = cartOutcome?.type === 'rep-login-required';
  const cartResultText = {
    checking: '담을 수 있는지 확인하는 중입니다.',
    adding: '담는 중입니다. 잠시만 기다려주세요.',
    cart: isCartDone
      ? `${cartItem?.menuNm || '주문한 메뉴'} 1건을 담았습니다.${cartItem?.message ? ` (${cartItem.message})` : ''}`
      : `${cartItem?.menuNm || '주문한 메뉴'} 담기에 실패했습니다. ${cartItem?.message || ''} 다시 담기 전에 내역에서 실제 장바구니를 확인해주세요.`,
    'cart-failed': `담기에 실패했습니다. ${cartOutcome?.message} 내역에서 실제 장바구니를 확인하고, 담기지 않았으면 일괄 담기해주세요.`,
    'no-items': '담을 투썸 메뉴가 없습니다.',
    'orders-unknown': '주문 목록을 확인하지 못해 담지 않았습니다. 내역에서 일괄 담기해주세요.',
    'store-closed': '매장이 닫혀 있어 담지 않았습니다. 매장이 열리면 내역에서 일괄 담기해주세요.',
    'store-unknown': '매장이 열려 있는지 확인하지 못해 담지 않았습니다. 잠시 후 내역에서 일괄 담기해주세요.',
    'local-only': '담지 않았습니다. 나중에 내역에서 일괄 담기할 수 있습니다.',
    'reps-unknown': '대표 목록을 확인하지 못해 담지 않았습니다. 내역에서 일괄 담기해주세요.',
    'rep-login-required': cartOutcome?.message || '투썸 로그인이 필요합니다. 로그인하면 방금 주문을 장바구니에 담습니다.',
  }[cartOutcome?.type];

  const renderPinInput = (label, field, placeholder) => (
    <TextInput
      type="password"
      inputMode="numeric"
      label={label}
      placeholder={placeholder}
      value={repForm[field]}
      onChange={(value) => setRepForm({ ...repForm, [field]: onlyDigits(value) })}
      autoComplete="off"
      width="100%"
    />
  );

  const renderPersonSelector = (props) => (
    <Selector
      isLabelHidden
      variant="ghost"
      value={selectedTeam}
      onChange={(value) => {
        if (value === 'ADD_TEAM_MEMBER') {
          if (onAddTeamMember) onAddTeamMember();
        } else {
          handleTeamSelect(value);
        }
      }}
      options={[
        ...teams.map((team) => ({ value: String(team.id), label: team.name })),
        { value: 'ADD_TEAM_MEMBER', label: '+ 팀원 추가하기' },
      ]}
      presentation="adaptive"
      {...props}
    />
  );

  const renderMenuRow = (menu) => {
    const isSoldOut = menu.salesPsblQty === 0;
    return (
      <ListItem
        key={menu.id}
        className={`menu-row ${isSoldOut ? 'sold-out' : ''}`}
        startContent={<MenuThumbnail menu={menu} />}
        label={<Text className="menu-row-name">{menu.menuNm}{isSoldOut && <VisuallyHidden> 품절</VisuallyHidden>}</Text>}
        description={menu.category}
        endContent={(
          <Text type={isWide ? 'body' : 'supporting'} color="secondary" hasTabularNumbers className="menu-row-price">
            {isSoldOut ? '품절' : menu.saleAmt > 0 ? `${menu.saleAmt.toLocaleString()}원` : ''}
          </Text>
        )}
        isSelected={selectedTwosomeMenu === String(menu.id)}
        onClick={() => handleTwosomeMenuCardClick(menu)}
      />
    );
  };

  const renderPicker = (menu) => (
    <>
      <HStack className="picker-head" align="center" gap={3} width="100%">
        <MenuThumbnail menu={menu} />
        <VStack gap={0} align="start" className="picker-title">
          <Heading level={2}>{menu.menuNm}</Heading>
          {renderPersonSelector({
            label: '주문자',
            size: 'sm',
            controlClassName: 'picker-person',
            placeholder: '주문자 선택',
            renderValue: (option) => `${option.label}님 주문`,
          })}
        </VStack>
        {!isWide && <IconButton className="picker-close" label="닫기" variant="ghost" icon={<Icon icon="close" />} onClick={clearMenu} />}
      </HStack>

      {(menuOptions?.groups || []).length > 0 && (
        <VStack gap={0} className="picker-options">
          {menuOptions.groups.map((group) => {
            const name = group.grpNm.replace(/\s*선택$/, ''); // '컵 선택' 처럼 이름에 선택이 붙어 온다
            return (
              <HStack key={group.grpCd} align="start" gap={2} className="option-group">
                <VStack gap={0} className="option-name">
                  <Text color="secondary">{name}</Text>
                  {!selectedOpts[group.grpCd] && <Text type="supporting" className="option-required-mark">선택 필요</Text>}
                </VStack>
                <ToggleButtonGroup
                  label={name}
                  type="single"
                  value={selectedOpts[group.grpCd] || null}
                  onChange={(value) => {
                    if (!value) return;
                    const next = { ...selectedOpts, [group.grpCd]: value };
                    const groupIdx = menuOptions.groups.findIndex((item) => item.grpCd === group.grpCd);
                    menuOptions.groups.slice(groupIdx + 1).forEach((item) => {
                      next[item.grpCd] = resolveAutoSelectOpt(item, next);
                    });
                    setSelectedOpts(next);
                    setVariantInfo(null);
                    setVariantFailed(false);
                  }}
                >
                  {getVisibleOptions(group).map((option) => (
                    <ToggleButton
                      key={option.opts}
                      value={option.opts}
                      className={`option-chip ${selectedOpts[group.grpCd] === option.opts ? 'selected' : ''}`}
                      label={option.optNm || option.opts}
                    />
                  ))}
                </ToggleButtonGroup>
              </HStack>
            );
          })}
        </VStack>
      )}

      {hasCustom ? (
        <Collapsible
          className="picker-custom"
          trigger={(
            <VStack gap={0} align="start">
              <Text>퍼스널 옵션</Text>
              <Text type="supporting">
                {customSummary
                  ? `${customSummary}, +${getCustomTotalPrice().toLocaleString()}원`
                  : (customOptions.categories || []).map((category) => category.categoryName).join(', ') || '선택'}
              </Text>
            </VStack>
          )}
          isOpen={customOptionsOpen}
          onOpenChange={setCustomOptionsOpen}
        >
          <CustomOptionsPanel
            customOptions={customOptions}
            selectedCustom={selectedCustom}
            onChange={setSelectedCustom}
            onClose={() => setCustomOptionsOpen(false)}
          />
        </Collapsible>
      ) : (
        <HStack justify="between" align="center" gap={3} className="picker-custom is-status">
          <VStack gap={0} align="start">
            <Text>퍼스널 옵션</Text>
            <Text type="supporting" role="status">
              {customOptionsStatus === 'error' ? '불러오지 못했습니다'
                : customOptionsStatus === 'empty' ? '이 메뉴에는 없습니다'
                  : customOptionsStatus === 'loading' || optionsLoading ? '불러오는 중…'
                    : pickerNotice ? '지금은 고를 수 없습니다'
                      : '옵션을 모두 고르면 선택할 수 있습니다'}
            </Text>
          </VStack>
          {customOptionsStatus === 'error' && (
            <Button label="다시 시도" variant="secondary" size="sm" onClick={() => setCustomOptionsRetry((retry) => retry + 1)} />
          )}
        </HStack>
      )}

      <VStack gap={3} className="picker-pay">
        {pickerNotice && (
          <Banner
            status="warning"
            title={pickerNotice}
            endContent={optionsError && (
              <Button label="다시 시도" variant="secondary" size="sm" onClick={() => handleTwosomeMenuSelect(String(menu.id), menu.menuCd, menu.midCd, savedOptionRef.current)} />
            )}
          />
        )}
        <HStack justify="between" align="center" gap={3} width="100%" className="picker-price">
          <Text type="supporting">예상 가격</Text>
          {!isPriceLoading && !needsOptions && variantInfo?.price != null ? (
            <Text size="xl" weight="bold" hasTabularNumbers>{(variantInfo.price + getCustomTotalPrice()).toLocaleString()}원</Text>
          ) : (
            <Text type="supporting">
              {isPriceLoading ? '확인 중' : needsOptions ? '옵션을 모두 고르면 표시됩니다'
                : optionsError || variantFailed === 'error' ? '확인하지 못했습니다' : '가격 정보 없음'}
            </Text>
          )}
        </HStack>
        <Button
          className="order-button"
          label={optionsError ? '주문하기' : orderLabel}
          variant="primary"
          size="lg"
          width="100%"
          onClick={handleOrder}
          isDisabled={isCartLoading}
          isLoading={isCartLoading}
        />
        <Text type="supporting" justify={isWide ? 'start' : 'center'} display="block">
          {optionsError ? '옵션 없이 팀 주문서에 저장합니다. 옵션이 있는 메뉴는 장바구니에 담기지 않습니다' : orderDestination}
        </Text>
      </VStack>
    </>
  );

  // 새로 읽은 목록에서 빠진 메뉴와 내려가는 중인 창은 마지막으로 보인 내용을 유지한다
  pickedMenuRef.current = getSelectedMenuInfo() || pickedMenuRef.current;
  if (selectedTwosomeMenu && pickedMenuRef.current) pickerRef.current = renderPicker(pickedMenuRef.current);

  return (
    <div className="order-page">
      {(error || menuFailed) && (
        <Banner
          status="error"
          title="주문 정보 확인 실패"
          description={[error, menuFailed && '메뉴 정보를 불러오지 못했습니다.'].filter(Boolean).join(' ')}
        />
      )}

      <div className="order-layout">
        <VStack gap={2} className="order-main">
          <HStack justify="between" align="center" gap={3} width="100%">
            <VisuallyHidden as="h1">커피 주문</VisuallyHidden>
            {renderPersonSelector({
              label: '주문자 이름 선택',
              size: 'lg',
              controlClassName: 'orderer',
              placeholder: '주문자 선택',
              renderValue: (option) => `${option.label}님 주문`,
            })}
            <Button
              label={isStoreOpen ? '영업 중' : isStoreOpen === null ? '영업 확인 중' : '매장 닫힘'}
              aria-haspopup="dialog"
              className="store-status"
              variant="ghost"
              size="sm"
              icon={<StatusDot variant={isStoreOpen ? 'success' : 'neutral'} label="" aria-hidden="true" />}
              endContent={<Icon icon="chevronDown" />}
              onClick={() => setIsRepInfoOpen(true)}
            />
          </HStack>

          {/* 최근 주문 표시 (레거시 CUSTOM 주문은 투썸 메뉴가 아니므로 재주문 불가) */}
          {latestOrder && (
            <Card padding={3}>
              <HStack justify="between" align="center" gap={3} width="100%">
                <VStack gap={0} className="recent-order">
                  <Text type="supporting">
                    최근 주문 {new Date(latestOrder.orderDate).getMonth() + 1}/{new Date(latestOrder.orderDate).getDate()}
                  </Text>
                  <Text weight="semibold">{latestOrder.menuName}</Text>
                  {latestOrder.personalOption && <Text type="supporting">{latestOrder.personalOption}</Text>}
                  {latestOrder.menuType !== 'TWOSOME' && <Text type="supporting">투썸 메뉴가 아니어서 다시 주문할 수 없습니다</Text>}
                </VStack>
                {latestOrder.menuType === 'TWOSOME' && (
                  // 앞사람 주문을 저장하는 동안 열면, 저장이 끝날 때 이 사람 창까지 닫힌다
                  <Button label="다시 주문" variant="secondary" size="sm" onClick={handleReorderClick} isDisabled={isCartLoading} />
                )}
              </HStack>
            </Card>
          )}

          {loading ? (
            <div className="loading" role="status">메뉴를 불러오는 중...</div>
          ) : (
            <>
              <TextInput
                type="search"
                label="메뉴 이름으로 찾기"
                isLabelHidden
                htmlName="menuSearch"
                autoComplete="off"
                placeholder="메뉴 이름으로 찾기"
                startIcon="search"
                size="lg"
                controlClassName="menu-search"
                value={menuSearchQuery}
                onChange={setMenuSearchQuery}
                hasClear
                width="100%"
              />
              <VStack gap={0}>
                {isSearching ? (
                  <VStack gap={0} className="search-status">
                    <Text type="supporting" role="status">
                      {visibleMenus.length > 0 ? `검색 결과 ${visibleMenus.length}건` : `'${menuSearchQuery}'에 대한 검색 결과가 없습니다.`}
                    </Text>
                    {isTemperatureIgnored && <Text type="supporting">음료 온도는 메뉴를 고른 뒤 옵션에서 선택해주세요.</Text>}
                  </VStack>
                ) : categories.length > 0 && (
                  <TabList role="tablist" aria-label="메뉴 분류" value={currentCategory} onChange={setSelectedCategory} hasDivider isFullBleed>
                    {categories.map((category) => <Tab key={category} value={category} label={category} panelId="menu-list" />)}
                  </TabList>
                )}
                <VStack id="menu-list" role={isSearching ? 'region' : 'tabpanel'} aria-label={isSearching ? '검색 결과' : currentCategory}>
                  {visibleMenus.length > 0 && (
                    <List className="menu-list" hasDividers edge="outset">
                      {visibleMenus.slice(0, visibleMenuCount).map(renderMenuRow)}
                    </List>
                  )}
                  {hasMoreMenus && (
                    <div ref={menuSentinelRef} className="menu-scroll-sentinel" data-testid="menu-scroll-sentinel" aria-hidden="true" />
                  )}
                </VStack>
              </VStack>
            </>
          )}
        </VStack>

        {isWide && (
          <VStack as="aside" gap={0} className="order-side" aria-label="옵션과 담기">
            {selectedTwosomeMenu ? pickerRef.current
              : <Text color="secondary">메뉴를 고르면 옵션과 가격이 여기에 표시됩니다.</Text>}
          </VStack>
        )}
      </div>

      {!isWide && (
        <BottomSheet
          isOpen={Boolean(selectedTwosomeMenu)}
          onOpenChange={(isOpen) => { if (!isOpen) clearMenu(); }}
          label={`${pickedMenuRef.current?.menuNm || ''} 옵션과 담기`}
          height="hug"
          padding={0}
          className="order-sheet"
        >
          {pickerRef.current}
        </BottomSheet>
      )}

      <Modal isOpen={isRepInfoOpen} onClose={() => setIsRepInfoOpen(false)} title="대표와 장바구니">
        <Text type="supporting">
          {isStoreOpen
            ? '매장이 열려 있어 로그인한 대표의 투썸 장바구니에 담을 수 있습니다.'
            : isStoreOpen === null
              ? '영업 여부를 아직 확인하지 못했습니다. 주문할 때 다시 확인합니다.'
              : '매장이 닫혀 있습니다. 지금 주문하면 팀 주문서에만 저장됩니다.'}
        </Text>
        {repList.length > 0 ? (
          <List hasDividers edge="flush">
            {repList.map((rep) => (
              <ListItem
                key={rep.id}
                label={rep.name}
                description={rep.statusReason}
                startContent={<StatusDot variant={rep.twosomeStatus === 'ACTIVE' ? 'success' : 'neutral'} label="" aria-hidden="true" />}
              />
            ))}
          </List>
        ) : (
          <Text>
            {isRepListReady
              ? '등록된 대표가 없습니다. 주문한 뒤 대표 등록과 투썸 로그인을 진행할 수 있습니다.'
              : '대표 목록을 아직 확인하지 못했습니다. 주문할 때 다시 확인합니다.'}
          </Text>
        )}
        {repMe && (
          <VStack gap={2} width="100%">
            <Text>{repMe.name} 대표로 로그인됨</Text>
            <HStack justify="end" gap={2} width="100%">
              <Button label="PIN 변경" variant="secondary" onClick={() => { setIsRepInfoOpen(false); setRepModalMode('change'); }} />
              <Button label="대표 로그아웃" variant="secondary" onClick={() => { setIsRepInfoOpen(false); handleRepLogout(); }} />
            </HStack>
          </VStack>
        )}
      </Modal>

      {/* 대표 로그인, 등록, PIN 변경 */}
      <Modal isOpen={repModalMode === 'login'} onClose={closeRepModal} title="대표 로그인" purpose="form">
        <VStack as="form" gap={3} onSubmit={onSubmit(handleRepLogin)}>
          <Selector
            label="대표 선택"
            placeholder="선택해주세요"
            value={repForm.memberId}
            onChange={(memberId) => setRepForm({ ...repForm, memberId })}
            options={repList.map((rep) => ({ value: String(rep.id), label: `${rep.name} (${rep.teamName})` }))}
            presentation="adaptive"
            width="100%"
          />
          {renderPinInput('PIN (숫자 6자리)', 'pin', 'PIN 입력')}
          <HStack gap={2} justify="end" wrap="wrap" width="100%">
            <Button label="본인 팀원으로 대표 등록" variant="secondary" onClick={() => { resetRepForm(); setRepModalMode('setup'); }} />
            <Button type="submit" label="로그인" variant="primary" isDisabled={repLoading} isLoading={repLoading} />
          </HStack>
        </VStack>
      </Modal>

      <Modal isOpen={repModalMode === 'setup'} onClose={closeRepModal} title="대표 등록 및 PIN 생성" purpose="form">
        <VStack as="form" gap={3} onSubmit={onSubmit(handleRepPinSetup)}>
          {pendingCartOrder && <Text weight="semibold">방금 주문은 팀 주문서에 저장했습니다.</Text>}
          <Text type="supporting">대표로 등록하고 투썸에 한 번 로그인하면, 주문한 메뉴가 그 대표의 실제 투썸 장바구니에 담깁니다. 이미 대표라면 새 PIN을 만들지 말고 기존 PIN으로 로그인해주세요.</Text>
          <Selector
            label="본인 팀원 선택"
            placeholder="선택해주세요"
            value={repForm.teamMemberId}
            onChange={(teamMemberId) => setRepForm({ ...repForm, teamMemberId })}
            options={teams.map((team) => ({ value: String(team.id), label: team.name }))}
            presentation="adaptive"
            width="100%"
          />
          {renderPinInput('새 PIN (숫자 6자리)', 'newPin', '새 PIN')}
          {renderPinInput('새 PIN 확인', 'newPinConfirm', '새 PIN 재입력')}
          <HStack gap={2} justify="end" wrap="wrap" width="100%">
            <Button label="로그인으로 돌아가기" variant="secondary" onClick={() => { resetRepForm(); setRepModalMode('login'); }} />
            <Button type="submit" label="PIN 설정" variant="primary" isDisabled={repLoading} isLoading={repLoading} />
          </HStack>
        </VStack>
      </Modal>

      <Modal isOpen={repModalMode === 'change'} onClose={closeRepModal} title="PIN 변경" purpose="form">
        <VStack as="form" gap={3} onSubmit={onSubmit(handleRepPinChange)}>
          {renderPinInput('현재 PIN', 'currentPin', '현재 PIN')}
          {renderPinInput('새 PIN (숫자 6자리)', 'newPin', '새 PIN')}
          {renderPinInput('새 PIN 확인', 'newPinConfirm', '새 PIN 재입력')}
          <HStack gap={2} justify="end" width="100%">
            <Button label="취소" variant="secondary" onClick={closeRepModal} />
            <Button type="submit" label="PIN 변경" variant="primary" isDisabled={repLoading} isLoading={repLoading} />
          </HStack>
        </VStack>
      </Modal>

      {/* 대표 투썸 로그인 (캡차는 직접 입력) */}
      <Modal isOpen={repTwosomeModal === 'login'} onClose={closeRepTwosomeModal} title="투썸 로그인" purpose="form">
        <VStack as="form" gap={3} onSubmit={onSubmit(handleRepTwosomeLogin)}>
          <Text type="supporting">투썸 계정으로 로그인합니다. 새 로그인으로 인해 투썸하트 앱이 로그아웃될 수 있습니다.</Text>
          <TextInput
            label="투썸 아이디"
            placeholder="투썸하트 아이디"
            value={repTwosomeForm.loginId}
            onChange={(loginId) => setRepTwosomeForm({ ...repTwosomeForm, loginId })}
            autoComplete="off"
            hasAutoCorrect={false}
            hasSpellCheck={false}
            width="100%"
          />
          <TextInput
            type="password"
            label="패스워드"
            placeholder="패스워드"
            value={repTwosomeForm.loginPwd}
            onChange={(loginPwd) => setRepTwosomeForm({ ...repTwosomeForm, loginPwd })}
            width="100%"
          />
          <HStack gap={3} align="center" wrap="wrap" width="100%">
            {repCaptcha ? (
              <img className="twosome-captcha-img" src={repCaptcha.imageBase64} alt="캡차" />
            ) : (
              <div className="twosome-captcha-loading">{repCaptchaFailed ? '캡차를 불러오지 못했습니다.' : '캡차 로딩 중...'}</div>
            )}
            <Button label="캡차 새로고침" variant="secondary" onClick={requestRepCaptcha} isDisabled={repLoading} />
          </HStack>
          <TextInput
            inputMode="numeric"
            label="캡차 입력 (6자리 숫자)"
            placeholder="이미지의 숫자 6자리 입력"
            value={repCaptchaAnswer}
            onChange={(value) => setRepCaptchaAnswer(onlyDigits(value))}
            autoComplete="off"
            width="100%"
          />
          <HStack gap={2} justify="end" width="100%">
            <Button label="취소" variant="secondary" onClick={closeRepTwosomeModal} isDisabled={repLoading} />
            <Button type="submit" label="로그인" variant="primary" isDisabled={repLoading} isLoading={repLoading} />
          </HStack>
        </VStack>
      </Modal>

      <OrderChangeModal
        isOpen={isOrderChangeModalOpen}
        onClose={() => setIsOrderChangeModalOpen(false)}
        onConfirm={handleOrderChangeConfirm}
        onAdd={handleOrderAddConfirm}
        teamName={orderChangeData?.teamName}
        existingOrders={orderChangeData?.existingOrders || []}
        selectedExistingId={orderChangeData?.selectedExistingId}
        onSelectExisting={(id) => setOrderChangeData((previous) => ({ ...previous, selectedExistingId: id }))}
        newOrder={orderChangeData?.new}
        loading={isCartLoading}
      />

      <ReorderModal
        isOpen={isReorderModalOpen}
        onClose={() => setIsReorderModalOpen(false)}
        onConfirm={handleReorderConfirm}
        latestOrder={latestOrder}
        needsOptions={reorderNeedsOptions}
        destination={orderDestination}
        isLoading={isCartLoading}
      />

      <RepSelectModal
        isOpen={repSelectOpen}
        reps={repList}
        selectedId={selectedTargetRepId}
        onSelect={setSelectedTargetRepId}
        onConfirm={handleTargetRepConfirm}
        onCancel={handleTargetRepCancel}
        loading={isCartLoading}
      />

      <Modal isOpen={isCombinedResultOpen} onClose={() => setIsCombinedResultOpen(false)} title="주문 결과">
        {/* 목록은 설명을 문자열로 넘기면 한 줄로 자르므로 Text 로 감싼다 */}
        <List hasDividers edge="flush">
          <ListItem
            align="first-line"
            startContent={<StatusDot variant="success" label="" aria-hidden="true" />}
            label="팀 주문서"
            description={<Text type="supporting">주문 1건을 저장했습니다.</Text>}
          />
          {cartNotice && (
            <ListItem
              align="first-line"
              startContent={<StatusDot variant="neutral" label="" aria-hidden="true" />}
              label="바꾸기 전 메뉴"
              description={<Text type="supporting">{cartNotice}</Text>}
            />
          )}
          <ListItem
            align="first-line"
            startContent={(
              <StatusDot
                variant={isCartDone ? 'success' : isCartFailed ? 'error' : 'neutral'}
                isPulsing={['checking', 'adding'].includes(cartOutcome?.type)}
                label=""
                aria-hidden="true"
              />
            )}
            label={cartOutcome?.owner ? `${cartOutcome.owner} 대표의 투썸 장바구니` : '투썸 장바구니'}
            description={<Text type="supporting" role="status">{cartResultText}</Text>}
          />
        </List>
        {/* 확인하는 동안은 잠근다. 대표 선택 창으로 바뀌는 순간 같은 자리의 담기 단추가 눌릴 수 있다 */}
        <HStack gap={2} justify="end" width="100%">
          <Button label={isRepLoginNeeded ? '취소' : '확인'} variant={isRepLoginNeeded ? 'secondary' : 'primary'} onClick={() => setIsCombinedResultOpen(false)} isDisabled={cartOutcome?.type === 'checking'} />
          {isRepLoginNeeded && <Button label="로그인하기" variant="primary" onClick={handleCombinedLogin} />}
        </HStack>
      </Modal>

      {/* 다른 창과 함께 열려도 위에 보이도록 마지막에 둔다 */}
      <AlertModal
        isOpen={isAlertOpen}
        onClose={closeAlert}
        message={alertConfig.message}
        title={alertConfig.title}
      />
      <ConfirmModal
        isOpen={isConfirmOpen}
        onClose={closeConfirm}
        onConfirm={confirmConfig.onConfirm}
        message={confirmConfig.message}
        title={confirmConfig.title}
      />
    </div>
  );
};

export default OrderPage;
