import React, { useState, useEffect, useRef } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { TextInput } from '@astryxdesign/core/TextInput';
import { teamAPI, departmentAPI, twosomeStoreAPI, adminAPI } from '../services/api';
import { useDepartment } from '../context/DepartmentContext';
import Modal from '../components/Modal';
import AlertModal from '../components/AlertModal';
import ConfirmModal from '../components/ConfirmModal';
import AdminPage from './AdminPage';
import PageHeader from '../components/PageHeader';
import useModal from '../hooks/useModal';
import { isWithinStoreHours } from '../utils/storeHours';
import './ManagePage.css';
import './ManageLayout.css';

const ManagePage = ({ initialTab }) => {
  const { selectedDepartment, selectedDepartmentId, setSelectedDepartment, refreshDepartments } = useDepartment();
  const getInitialTab = () => initialTab === 'menu' ? 'settings' : (initialTab || 'team');
  const [activeTab, setActiveTab] = useState(getInitialTab());
  const [teams, setTeams] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [twosomeSession, setTwosomeSession] = useState(null);
  const [twosomeHealth, setTwosomeHealth] = useState(null);
  const [menuRefreshDiff, setMenuRefreshDiff] = useState(undefined); // null 은 갱신 기록 없음, undefined 는 조회하지 못한 상태
  const [storeInfo, setStoreInfo] = useState(null);
  const [showTwosomeLogin, setShowTwosomeLogin] = useState(false);
  const [captcha, setCaptcha] = useState(null);
  const [twosomeForm, setTwosomeForm] = useState({ loginId: '', loginPwd: '', answerCd: '' });
  const [isTwosomeLoading, setIsTwosomeLoading] = useState(false);
  const [twosomeNotice, setTwosomeNotice] = useState('');
  const [adminToken, setAdminToken] = useState(localStorage.getItem('adminToken'));
  const [adminPassword, setAdminPassword] = useState('');
  const [adminLoginLoading, setAdminLoginLoading] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState('create');
  const [modalType, setModalType] = useState('');
  const [formData, setFormData] = useState({});
  const {
    isAlertOpen, alertConfig, showAlert, closeAlert,
    isConfirmOpen, confirmConfig, showConfirm, closeConfirm,
  } = useModal();
  const [isSaving, setIsSaving] = useState(false); // 저장 중에 다시 눌러 같은 이름이 두 번 등록되지 않게 한다
  const departmentRef = useRef(selectedDepartmentId);
  departmentRef.current = selectedDepartmentId;

  useEffect(() => {
    if (initialTab) setActiveTab(initialTab === 'menu' ? 'settings' : initialTab);
  }, [initialTab]);

  useEffect(() => {
    setTeams([]); // 새 목록이 오기 전에 이전 부서 팀원을 고치거나 지우지 못하게 한다
  }, [selectedDepartmentId]);

  useEffect(() => {
    if (['department', 'settings'].includes(activeTab) || selectedDepartmentId
      || (activeTab === 'admin' && adminToken)) loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, adminToken, selectedDepartmentId]);

  const loadData = async () => {
    try {
      if (activeTab === 'team') {
        const list = await teamAPI.getAll(selectedDepartmentId);
        if (departmentRef.current === selectedDepartmentId) setTeams(list);
      } else if (activeTab === 'department') {
        setDepartments(await departmentAPI.getAll());
      } else if (activeTab === 'admin' && adminToken) {
        await loadTwosomeSession();
      } else if (activeTab === 'settings') {
        loadMenuRefreshDiff();
        const info = await twosomeStoreAPI.getStoreInfo();
        setStoreInfo({ ...info, currentlyOpen: isWithinStoreHours(info) });
      }
    } catch (err) {
      showAlert('설정 정보를 불러오지 못했습니다.');
    }
  };

  // 팀원 관리
  const handleCreateTeam = () => {
    setModalMode('create');
    setModalType('team');
    setFormData({ name: '' });
    setIsModalOpen(true);
  };

  const handleEditTeam = (team) => {
    setModalMode('edit');
    setModalType('team');
    setFormData(team);
    setIsModalOpen(true);
  };

  const handleSaveTeam = async () => {
    try {
      if (modalMode === 'create') {
        await teamAPI.create({ ...formData, departmentId: selectedDepartmentId });
      } else {
        await teamAPI.update(formData.id, formData);
      }
      setIsModalOpen(false);
      loadData();
    } catch (err) {
      showAlert('저장 실패했습니다.');
    }
  };

  const handleDeleteTeam = async (id) => {
    showConfirm('대표로 등록된 팀원이면 대표 등록과 투썸 연동도 함께 해제됩니다. 삭제하시겠습니까?', async () => {
      try {
        await teamAPI.delete(id);
        loadData();
      } catch (err) {
        showAlert('삭제 실패했습니다.');
      }
    });
  };

  const handleSave = async () => {
    if (!formData.name?.trim()) {
      showAlert(modalType === 'department' ? '부서명을 입력해주세요.' : '이름을 입력해주세요.');
      return;
    }
    setIsSaving(true);
    await (modalType === 'department' ? handleSaveDepartment() : handleSaveTeam());
    setIsSaving(false);
  };

  // 부서 관리
  const handleCreateDepartment = () => {
    setModalMode('create');
    setModalType('department');
    setFormData({ name: '' });
    setIsModalOpen(true);
  };

  const handleEditDepartment = (department) => {
    setModalMode('edit');
    setModalType('department');
    setFormData(department);
    setIsModalOpen(true);
  };

  const handleSaveDepartment = async () => {
    try {
      if (modalMode === 'create') {
        await departmentAPI.create(formData);
      } else {
        await departmentAPI.update(formData.id, formData);
      }
      setIsModalOpen(false);
      loadData();
      refreshDepartments(); // 헤더의 부서 드롭다운도 업데이트
    } catch (err) {
      showAlert('저장 실패했습니다.');
    }
  };

  const handleDeleteDepartment = async (id) => {
    if (id === selectedDepartmentId) {
      showAlert('현재 선택된 부서는 삭제할 수 없습니다.');
      return;
    }
    showConfirm('부서를 삭제하면 부서 목록에서 사라지고 그 부서로는 주문할 수 없습니다. 소속 대표의 등록과 투썸 연동도 해제됩니다. 팀원과 지난 주문 기록은 남습니다. 삭제하시겠습니까?', async () => {
      try {
        await departmentAPI.delete(id);
        loadData();
        refreshDepartments(); // 헤더의 부서 드롭다운도 업데이트
      } catch (err) {
        showAlert('삭제 실패했습니다.');
      }
    });
  };

  const handleAdminLogin = async () => {
    if (!adminPassword) {
      showAlert('관리자 비밀번호를 입력해주세요.');
      return;
    }
    setAdminLoginLoading(true);
    try {
      const result = await adminAPI.login(adminPassword);
      localStorage.setItem('adminToken', result.token);
      setAdminToken(result.token);
      setAdminPassword('');
    } catch (err) {
      showAlert(err.detail || err.message || '관리자 로그인에 실패했습니다.');
    } finally {
      setAdminLoginLoading(false);
    }
  };

  const handleAdminLogout = () => {
    localStorage.removeItem('adminToken');
    setAdminToken(null);
  };

  // 관리자 토큰이 만료됐으면 로그인 화면으로 돌려보낸다
  const isAdminExpired = (err) => {
    if (err.message !== 'ADMIN_AUTH_FAILED') return false;
    setTwosomeNotice('');
    handleAdminLogout();
    showAlert(err.detail || '관리자 로그인이 만료되었습니다. 다시 로그인해주세요.');
    return true;
  };

  // ==================== 투썸 연동 (PoC) ====================

  const loadTwosomeSession = async () => {
    try {
      const session = await twosomeStoreAPI.getSession();
      setTwosomeSession(session);
    } catch (err) {
      console.error('투썸 세션 조회 실패:', err);
    }
  };

  // 연동 상태 패널 (헬스체크) 조회
  const loadTwosomeHealth = async () => {
    try {
      const health = await twosomeStoreAPI.getHealth();
      setTwosomeHealth(health);
    } catch (err) {
      console.error('투썸 연동 상태 조회 실패:', err);
    }
    await loadMenuRefreshDiff();
  };

  const loadMenuRefreshDiff = async () => {
    try {
      const diff = await twosomeStoreAPI.getMenuRefreshDiff();
      setMenuRefreshDiff(diff && Object.keys(diff).length > 0 ? diff : null);
    } catch (err) {
      console.error('메뉴 새로고침 diff 조회 실패:', err);
    }
  };

  // 관리자 투썸 연동 화면이 열린 동안 60초 간격으로 상태 패널 갱신
  useEffect(() => {
    if (activeTab !== 'admin' || !adminToken) {
      return undefined;
    }
    loadTwosomeHealth();
    const intervalId = setInterval(loadTwosomeHealth, 60000);
    return () => clearInterval(intervalId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, adminToken]);

  // 마지막 성공 시각으로부터 경과 시간(분) 문자열
  const formatMinutesAgo = (isoDateTime) => {
    if (!isoDateTime) return '없음';
    const minutes = Math.floor((Date.now() - new Date(isoDateTime).getTime()) / 60000);
    if (minutes < 1) return '방금 전';
    if (minutes < 60) return `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    return `${hours}시간 전`;
  };

  const formatDateTime = (isoDateTime) => {
    if (!isoDateTime) return '없음';
    const d = new Date(isoDateTime);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };

  // 성공과 실패는 서로 다른 유형으로 쌓이므로 두 유형의 마지막 시각을 비교한다
  const buildIndicatorSummary = (successType, failType) => {
    const indicators = twosomeHealth?.indicators || [];
    const lastSuccessAt = indicators.find((i) => i.eventType === successType)?.lastSuccessAt || null;
    const lastFailureAt = indicators.find((i) => i.eventType === failType)?.lastFailureAt || null;
    return { ok: !lastFailureAt || new Date(lastSuccessAt) >= new Date(lastFailureAt), lastSuccessAt };
  };

  const requestCaptcha = async () => {
    setIsTwosomeLoading(true);
    setCaptcha(null); // 캡차는 1회용이라 새로 받지 못해도 남기지 않는다
    setTwosomeForm((form) => ({ ...form, answerCd: '' }));
    try {
      const data = await twosomeStoreAPI.requestCaptcha();
      setCaptcha(data);
    } catch (err) {
      isAdminExpired(err); // 그 밖의 실패는 로그인 실패 사유를 덮지 않도록 그림 자리에 보여준다
    } finally {
      setIsTwosomeLoading(false);
    }
  };

  const handleTwosomeLoginClick = () => {
    setTwosomeNotice('');
    setTwosomeForm({ loginId: '', loginPwd: '', answerCd: '' });
    setShowTwosomeLogin(true);
    requestCaptcha();
  };

  const handleTwosomeLoginSubmit = async () => {
    if (!captcha) {
      showAlert('캡차를 먼저 불러와주세요.');
      return;
    }
    if (!twosomeForm.loginId || !twosomeForm.loginPwd || !twosomeForm.answerCd) {
      showAlert('아이디, 비밀번호, 캡차를 모두 입력해주세요.');
      return;
    }

    setIsTwosomeLoading(true);
    try {
      const result = await twosomeStoreAPI.login({
        contextId: captcha.contextId,
        loginId: twosomeForm.loginId,
        loginPwd: twosomeForm.loginPwd,
        answerCd: twosomeForm.answerCd,
      });

      if (result.status === 'SUCCESS') {
        setShowTwosomeLogin(false);
        setCaptcha(null);
        setTwosomeForm({ loginId: '', loginPwd: '', answerCd: '' });
        setTwosomeNotice(result.message || '로그인되었습니다.');
        await loadTwosomeSession();
        await loadTwosomeHealth();
      } else {
        showAlert(result.message || '로그인에 실패했습니다.');
        await requestCaptcha();
      }
    } catch (err) {
      if (isAdminExpired(err)) return;
      showAlert(err.detail || '로그인 요청 중 오류가 발생했습니다.');
      await requestCaptcha();
    } finally {
      setIsTwosomeLoading(false);
    }
  };

  const handleTwosomeLogout = async () => {
    setIsTwosomeLoading(true);
    try {
      await twosomeStoreAPI.logout();
      setTwosomeNotice('로그아웃되었습니다.');
      await loadTwosomeSession();
      await loadTwosomeHealth();
    } catch (err) {
      if (isAdminExpired(err)) return;
      showAlert(err.detail || '로그아웃에 실패했습니다.');
    } finally {
      setIsTwosomeLoading(false);
    }
  };

  const handleTwosomeMenuRefresh = async () => {
    setIsTwosomeLoading(true);
    try {
      const result = await twosomeStoreAPI.refreshMenu();
      setTwosomeNotice(result.message || `매장 메뉴 ${result.updatedCount}건으로 교체했습니다.`);
      await loadTwosomeSession();
      await loadTwosomeHealth();
    } catch (err) {
      if (isAdminExpired(err)) return;
      showAlert(err.detail || err.message || '메뉴 새로고침에 실패했습니다.');
      await loadTwosomeSession();
      await loadTwosomeHealth();
    } finally {
      setIsTwosomeLoading(false);
    }
  };

  // 자동 재로그인 (캡차 OCR + 관리자 자격증명, 수동 트리거)
  const handleTwosomeAutoLogin = async () => {
    setIsTwosomeLoading(true);
    setTwosomeNotice('자동 로그인 진행 중... (캡차 인식에는 10초 이상 걸릴 수 있습니다)');
    try {
      const result = await twosomeStoreAPI.autoLogin();
      setTwosomeNotice(
        result.success
          ? `자동 로그인 성공 (${result.attempts}회 시도)`
          : `자동 로그인 실패 (${result.attempts}회 시도): ${result.message}`
      );
      await loadTwosomeSession();
      await loadTwosomeHealth();
    } catch (err) {
      if (isAdminExpired(err)) return;
      setTwosomeNotice(`자동 로그인 실패: ${err.detail || err.message || '알 수 없는 오류'}`);
      await loadTwosomeSession();
      await loadTwosomeHealth();
    } finally {
      setIsTwosomeLoading(false);
    }
  };

  return (
    <div className="manage-page">
      <PageHeader title="설정" description="부서·팀원·대표와 서비스 연동을 관리합니다." />
      <div className="manage-tabs">
        <TabList value={activeTab} onChange={setActiveTab} hasDivider aria-label="설정 구역">
          <Tab value="department" label="부서 관리" />
          <Tab value="team" label="팀원 관리" />
          <Tab value="settings" label="매장·주문 안내" />
          <Tab value="reps" label="대표 관리" />
          <Tab value="admin" label="관리자" />
        </TabList>
      </div>

      <div className="manage-content">
        {/* 부서 관리 */}
        {activeTab === 'department' && (
          <div>
            <div className="section-header">
              <h2>부서 목록</h2>
              <button className="btn-add" onClick={handleCreateDepartment}>
                + 부서 추가
              </button>
            </div>
            <div className="list-grid">
              {departments.map((dept) => (
                <div
                  key={dept.id}
                  className={`list-item clickable ${dept.id === selectedDepartmentId ? 'current' : ''}`}
                  onClick={() => {
                    const foundDept = departments.find(d => d.id === dept.id);
                    if (foundDept) {
                      setSelectedDepartment(foundDept);
                      refreshDepartments();
                    }
                  }}
                >
                  <span>
                    {dept.name}
                    {dept.id === selectedDepartmentId && <span className="current-badge">현재</span>}
                  </span>
                  <div className="item-actions" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => handleEditDepartment(dept)}>수정</button>
                    <button
                      onClick={() => handleDeleteDepartment(dept.id)}
                      disabled={dept.id === selectedDepartmentId}
                    >
                      삭제
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 팀원 관리 */}
        {activeTab === 'team' && (
          <div>
            <div className="section-header">
              <h2>팀원 목록 ({selectedDepartment?.name || ''})</h2>
              <button className="btn-add" onClick={handleCreateTeam}>
                + 팀원 추가
              </button>
            </div>
            <div className="list-grid">
              {teams.map((team) => (
                <div key={team.id} className="list-item">
                  <span>{team.name}</span>
                  <div className="item-actions">
                    <button onClick={() => handleEditTeam(team)}>수정</button>
                    <button onClick={() => handleDeleteTeam(team.id)}>삭제</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="settings-form store-settings-panel">
            <h2>매장·주문 안내 <span className="department-badge">({selectedDepartment?.name || '전체'})</span></h2>
            <dl className="store-settings-list">
              <div><dt>대상 매장</dt><dd>{storeInfo?.storeNm || 'CJENM커머스부문점'}</dd></div>
              <div><dt>매장 영업시간</dt><dd>{storeInfo?.ordTime || '조회 실패'}</dd></div>
              <div><dt>현재 영업 상태</dt><dd>{storeInfo?.currentlyOpen ? '영업 중 · 실제 장바구니 담기 가능' : '매장 닫힘 또는 확인 불가 · 로컬 주문서만 저장 가능'}<br />주문할 때마다 영업시간을 다시 확인합니다.</dd></div>
              <div><dt>마지막 메뉴 갱신</dt><dd>{menuRefreshDiff?.executedAt ? `${formatDateTime(menuRefreshDiff.executedAt)} · ${menuRefreshDiff.success ? '성공' : '실패'}` : menuRefreshDiff === null ? '갱신 기록 없음' : '조회 실패'}</dd></div>
              <div><dt>자동 갱신 일정</dt><dd>관리자 투썸 연동으로 매일 오전 7시 40분부터 오후 8시 40분까지 1시간마다 실제 매장의 메뉴, 가격, 품절을 갱신합니다. 메뉴 옵션은 평일 아침에 나눠 읽어 메뉴마다 한 주에 한 번 확인합니다.</dd></div>
              <div><dt>로컬 주문서</dt><dd>대표 로그인이나 매장 영업 여부와 관계없이 항상 저장할 수 있습니다.</dd></div>
              <div><dt>투썸 장바구니</dt><dd>매장이 닫혀 있으면 외부 담기를 막고, 개장 후 실시간 장바구니 탭에서 미반영 주문을 일괄 담을 수 있습니다.</dd></div>
            </dl>
          </div>
        )}
        {activeTab === 'reps' && <AdminPage embedded />}
        {activeTab === 'admin' && !adminToken && (
          <div className="admin-login-card">
            <h2>관리자 로그인</h2>
            <p className="admin-login-desc">투썸 연동은 관리자만 설정할 수 있습니다. 업데이트 작성과 수정은 건의 게시판에서 할 수 있습니다.</p>
            <TextInput
              label="관리자 비밀번호"
              type="password"
              value={adminPassword}
              onChange={setAdminPassword}
              onEnter={handleAdminLogin}
              placeholder="관리자 비밀번호 : admin1234"
              autoComplete="current-password"
              hasAutoFocus
              width="100%"
            />
            <Button label="로그인" variant="primary" onClick={handleAdminLogin} isLoading={adminLoginLoading} isDisabled={adminLoginLoading} />
          </div>
        )}
        {activeTab === 'admin' && adminToken && (
          <div className="admin-tools-header">
            <h2>관리자 설정</h2>
            <Button label="관리자 로그아웃" variant="secondary" onClick={handleAdminLogout} />
          </div>
        )}

        {/* 관리자 계정의 메뉴 갱신·세션 상태 */}
        {activeTab === 'admin' && adminToken && (
          <div className="twosome-section">
            <div className="section-header">
              <h2>투썸 연동</h2>
              <span className={`twosome-status-badge ${(twosomeSession?.status || 'NONE').toLowerCase()}`}>
                {(!twosomeSession || twosomeSession.status === 'NONE') && '로그인 없음'}
                {twosomeSession?.status === 'ACTIVE' &&
                  `활성 (${twosomeSession.remainingMinutes}분 남음${twosomeSession.storeNm ? ` · ${twosomeSession.storeNm}` : ''}${twosomeSession.source === 'RESTORED' ? ' · Redis 복구' : ''})`}
                {twosomeSession?.status === 'EXPIRED' && '만료됨'}
              </span>
            </div>

            {/* 연동 상태 패널 (헬스체크) */}
            {twosomeHealth && (
              <div className="twosome-health-panel">
                {menuRefreshDiff && (
                  <div className="health-row">
                    <span className="health-label">메뉴 새로고침</span>
                    <span className={menuRefreshDiff.success ? 'health-ok' : 'health-bad'}>
                      {menuRefreshDiff.success ? '[성공]' : '[실패]'}
                    </span>
                    <span className="health-detail">
                      {formatDateTime(menuRefreshDiff.executedAt)}
                      {` · 신규 ${menuRefreshDiff.addedCount}, 가격변동 ${menuRefreshDiff.priceChangedCount}, 정리 ${menuRefreshDiff.cleanedCount}, 시즌종료 ${menuRefreshDiff.seasonEndedCount}, 품절 ${menuRefreshDiff.soldOutCount}`}
                    </span>
                  </div>
                )}
                <div className="health-row">
                  <span className="health-label">세션</span>
                  <span className={`health-status ${(twosomeHealth.session?.status || 'NONE').toLowerCase()}`}>
                    {(!twosomeHealth.session || twosomeHealth.session.status === 'NONE') && '로그인 없음'}
                    {twosomeHealth.session?.status === 'ACTIVE' && '활성'}
                    {twosomeHealth.session?.status === 'EXPIRED' && '만료됨'}
                  </span>
                  <span className="health-detail">
                    마지막 확인 {formatMinutesAgo(twosomeHealth.session?.lastSuccessAt)}
                    {twosomeHealth.session?.source === 'RESTORED' && ' · Redis 복구'}
                  </span>
                </div>
                {[
                  { label: '자동 로그인', successType: 'AUTO_RELOGIN_SUCCESS', failType: 'AUTO_RELOGIN_FAIL' },
                  { label: '메뉴 배치', successType: 'MENU_SYNC_SUCCESS', failType: 'MENU_SYNC_FAIL' },
                  { label: '메뉴 옵션', successType: 'MENU_OPTION_SYNC_SUCCESS', failType: 'MENU_OPTION_SYNC_FAIL' },
                  { label: '장바구니', successType: 'CART_ADD_SUCCESS', failType: 'CART_ADD_FAIL' },
                ].map((row) => {
                  const summary = buildIndicatorSummary(row.successType, row.failType);
                  return (
                    <div className="health-row" key={row.label}>
                      <span className="health-label">{row.label}</span>
                      <span className={summary.ok ? 'health-ok' : 'health-bad'}>
                        {summary.ok ? '[정상]' : '[확인필요]'}
                      </span>
                      <span className="health-detail">
                        마지막 성공: {formatDateTime(summary.lastSuccessAt)}
                      </span>
                    </div>
                  );
                })}

                <div className="health-events">
                  <div className="health-events-title">최근 이벤트</div>
                  {twosomeHealth.recentEvents && twosomeHealth.recentEvents.length > 0 ? (
                    <ul className="health-event-list">
                      {twosomeHealth.recentEvents.slice(0, 10).map((event) => (
                        <li key={event.id} className={event.success ? 'health-event-ok' : 'health-event-bad'}>
                          <span className="health-event-time">{formatDateTime(event.createdAt)}</span>
                          <span className="health-event-type">{event.eventType}</span>
                          <span className="health-event-result">{event.success ? '성공' : '실패'}</span>
                          <span className="health-event-msg">{event.message}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="health-events-empty">기록된 이벤트가 없습니다.</div>
                  )}
                </div>
              </div>
            )}

            <p className="sync-info">관리자 계정은 CJENM커머스부문점의 실제 판매 메뉴, 옵션, 가격을 조회하는 용도로만 사용합니다. 팀원이 선택하는 실제 장바구니는 각 대표의 계정으로 분리됩니다. 세션은 유휴 시 만료될 수 있습니다.</p>

            <div className="twosome-actions">
              {(!twosomeSession || twosomeSession.status !== 'ACTIVE') && !showTwosomeLogin && (
                <>
                  <button className="btn-sync" onClick={handleTwosomeLoginClick} disabled={isTwosomeLoading}>
                    로그인
                  </button>
                  <button
                    className="btn-sync btn-secondary"
                    onClick={handleTwosomeAutoLogin}
                    disabled={isTwosomeLoading}
                  >
                    {isTwosomeLoading ? '처리 중...' : '자동 로그인'}
                  </button>
                </>
              )}
              {twosomeSession?.status === 'ACTIVE' && (
                <>
                  <button
                    className="btn-sync"
                    onClick={handleTwosomeMenuRefresh}
                    disabled={isTwosomeLoading}
                  >
                    {isTwosomeLoading ? '처리 중...' : '메뉴 새로고침'}
                  </button>
                  <button
                    className="btn-sync btn-secondary"
                    onClick={handleTwosomeLogout}
                    disabled={isTwosomeLoading}
                  >
                    로그아웃
                  </button>
                </>
              )}
            </div>

            {/* 로그인 폼 */}
            {showTwosomeLogin && (
              <div className="twosome-login-form">
                <div className="twosome-captcha-row">
                  {captcha ? (
                    <img className="twosome-captcha-img" src={captcha.imageBase64} alt="캡차" />
                  ) : (
                    <div className="twosome-captcha-loading">{isTwosomeLoading ? '캡차 로딩 중...' : '캡차를 불러오지 못했습니다.'}</div>
                  )}
                  <button
                    className="btn-sync btn-secondary"
                    onClick={requestCaptcha}
                    disabled={isTwosomeLoading}
                  >
                    캡차 새로고침
                  </button>
                </div>

                <label className="form-label">투썸 아이디</label>
                <input
                  type="text"
                  value={twosomeForm.loginId}
                  onChange={(e) => setTwosomeForm({ ...twosomeForm, loginId: e.target.value })}
                  placeholder="투썸하트 아이디"
                  autoComplete="off"
                />

                <label className="form-label">투썸 비밀번호</label>
                <input
                  type="password"
                  value={twosomeForm.loginPwd}
                  onChange={(e) => setTwosomeForm({ ...twosomeForm, loginPwd: e.target.value })}
                  placeholder="비밀번호"
                />

                <label className="form-label">캡차 입력 (6자리 숫자)</label>
                <input
                  type="text"
                  value={twosomeForm.answerCd}
                  onChange={(e) => setTwosomeForm({ ...twosomeForm, answerCd: e.target.value.replace(/[^0-9]/g, '').slice(0, 6) })}
                  placeholder="이미지의 숫자 6자리 입력"
                  maxLength={6}
                />

                <div className="twosome-login-buttons">
                  <button
                    className="btn-sync"
                    onClick={handleTwosomeLoginSubmit}
                    disabled={isTwosomeLoading || !captcha}
                  >
                    {isTwosomeLoading ? '로그인 중...' : '로그인'}
                  </button>
                  <button
                    className="btn-sync btn-secondary"
                    onClick={() => {
                      setShowTwosomeLogin(false);
                      setCaptcha(null);
                    }}
                    disabled={isTwosomeLoading}
                  >
                    취소
                  </button>
                </div>
              </div>
            )}

            {/* 안내 / 결과 메시지 */}
            {twosomeNotice && (
              <div className="twosome-notice">
                {twosomeNotice}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 모달 */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={
          modalType === 'department'
            ? modalMode === 'create'
              ? '부서 추가'
              : '부서 수정'
            : modalMode === 'create'
              ? '팀원 추가'
              : '팀원 수정'
        }
      >
        <div className="modal-form">
          {modalType === 'department' && (
            <>
              <label>부서명</label>
              <input
                type="text"
                value={formData.name || ''}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="부서명을 입력하세요"
              />
            </>
          )}

          {modalType === 'team' && (
            <>
              <label>이름</label>
              <input
                type="text"
                value={formData.name || ''}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder="이름을 입력하세요"
              />
            </>
          )}

          <div className="modal-buttons">
            <button
              className="btn-primary"
              onClick={handleSave}
              disabled={isSaving}
            >
              저장
            </button>
            <button className="btn-secondary" onClick={() => setIsModalOpen(false)}>
              취소
            </button>
          </div>
        </div>
      </Modal>

      {/* Alert 모달 */}
      <AlertModal
        isOpen={isAlertOpen}
        onClose={closeAlert}
        message={alertConfig.message}
        title={alertConfig.title}
      />

      {/* Confirm 모달 */}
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

export default ManagePage;
