import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LiveCartPanel from './LiveCartPanel';
import { orderAPI, repAPI, twosomeStoreAPI } from '../services/api';

let mockTracker;
jest.mock('./TwosomeOrderTracker', () => function MockTwosomeOrderTracker(props) {
  mockTracker = props;
  return null;
});

jest.mock('../services/api', () => ({
  orderAPI: { getToday: jest.fn() },
  repAPI: {
    list: jest.fn(), repGetCart: jest.fn(), repAddToCart: jest.fn(),
    repRemoveCartItem: jest.fn(), repAdjustCartItemQty: jest.fn(), repClearCart: jest.fn(),
    login: jest.fn(), twosomeSession: jest.fn(),
  },
  twosomeStoreAPI: { getStoreInfo: jest.fn(), getCartCustomList: jest.fn() },
}));

const pass = async (seconds) => {
  for (let second = 0; second < seconds; second += 1) {
    await act(async () => { jest.advanceTimersByTime(1000); await Promise.resolve(); await Promise.resolve(); });
  }
};

describe('대표별 실시간 장바구니', () => {
  afterEach(() => jest.useRealTimers());

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    orderAPI.getToday.mockResolvedValue([]);
    twosomeStoreAPI.getStoreInfo.mockResolvedValue({ ordTime: '00:00 ~ 23:59' });
    repAPI.list.mockResolvedValue([
      { id: 1, name: '홍길동', twosomeStatus: 'ACTIVE', statusReason: '사용 가능' },
      { id: 2, name: '김대리', twosomeStatus: 'ACTIVE', statusReason: '사용 가능' },
      { id: 3, name: '박주임', twosomeStatus: 'EXPIRED', statusReason: '세션 만료 · 다시 로그인 필요' },
    ]);
  });

  test('빈 장바구니의 대표 이름과 마지막 확인 시각을 표시한다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    expect(await screen.findByText('현재는 홍길동의 장바구니가 비어 있습니다.')).toBeInTheDocument();
    expect(screen.getByText(/마지막 확인:/)).toBeInTheDocument();
    expect(repAPI.repGetCart).toHaveBeenCalledWith(1, { signal: undefined });
    fireEvent.click(screen.getByRole('combobox', { name: '장바구니 대표' }));
    expect(screen.getByRole('option', { name: /박주임/ })).toHaveAttribute('aria-disabled', 'true');
  });

  test('대표 전환 시 이전 장바구니 항목을 섞지 않는다', async () => {
    repAPI.repGetCart.mockImplementation((id) => Promise.resolve(id === 1 ? [{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: 'Americano', qty: 1, price: 4500,
    }] : []));
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);
    expect(await screen.findByText('Americano')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '장바구니 대표' }));
    fireEvent.click(await screen.findByRole('option', { name: /김대리/ }));

    expect(await screen.findByText('현재는 김대리의 장바구니가 비어 있습니다.')).toBeInTheDocument();
    expect(screen.queryByText('Americano')).not.toBeInTheDocument();
    expect(repAPI.repGetCart).toHaveBeenCalledWith(2, { signal: undefined });
  });

  test('수량을 바꿀 때 0원 퍼스널 옵션도 옮기고 옵션 조회에 실패하면 바꾸지 않는다', async () => {
    repAPI.repGetCart.mockResolvedValue([{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: 'Americano', qty: 1, price: 4500, cstmAmt: 0,
    }]);
    twosomeStoreAPI.getCartCustomList
      .mockRejectedValueOnce(new Error('조회 실패'))
      .mockResolvedValueOnce([{ grpCd: '1001', typeAddCd: '10', cstmAddCd: '10', cnt: 1, price: 0 }]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Americano 수량 늘리기' }));
    expect(await screen.findByText('수량 변경에 실패했습니다. 실제 장바구니 수량을 확인해주세요.')).toBeInTheDocument();
    expect(repAPI.repAdjustCartItemQty).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    fireEvent.click(screen.getByRole('button', { name: 'Americano 수량 늘리기' }));
    await waitFor(() => expect(repAPI.repAdjustCartItemQty).toHaveBeenCalledWith(
      'c1', '1', 2, [expect.objectContaining({ CSTM_GRP_CD: '1001', CSTM_ADD_CD: '10', CSTM_ORD_CNT: 1 })], 1, 1));
  });

  test('수량 변경이 실패하면 서버가 알려준 사유를 보여주고 장바구니를 다시 읽는다', async () => {
    const line = { cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: 'Americano', qty: 3, price: 4500 };
    repAPI.repGetCart.mockResolvedValueOnce([line]).mockResolvedValue([]);
    twosomeStoreAPI.getCartCustomList.mockResolvedValue([]);
    repAPI.repAdjustCartItemQty.mockRejectedValue(Object.assign(
      new Error('TWOSOME_INTEGRATION_ERROR'), { detail: '기존 3개를 지운 뒤 다시 담지 못했습니다.' }));
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Americano 수량 줄이기' }));

    expect(await screen.findByText('수량 변경에 실패했습니다. 기존 3개를 지운 뒤 다시 담지 못했습니다.')).toBeInTheDocument();
    expect(await screen.findByText('현재는 홍길동의 장바구니가 비어 있습니다.')).toBeInTheDocument();
  });

  test('항목 제거와 비우기의 결과를 받지 못하면 실패로 단정하지 않고 장바구니를 다시 읽는다', async () => {
    const lines = ['Americano', 'Latte'].map((menuNm, index) => (
      { cartNo: 'c1', cartDtlNo: String(index), menuCd: menuNm, menuNm, qty: 1, price: 4500 }));
    repAPI.repGetCart.mockResolvedValueOnce(lines).mockResolvedValueOnce(lines.slice(1)).mockResolvedValue([]);
    repAPI.repRemoveCartItem.mockRejectedValue(new Error('Failed to fetch'));
    repAPI.repClearCart.mockRejectedValue(Object.assign(
      new Error('TWOSOME_INTEGRATION_ERROR'), { detail: '투썸 응답이 늦습니다.' }));
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    fireEvent.click((await screen.findAllByRole('button', { name: '제거' }))[0]);
    expect(await screen.findByText('항목을 제거하지 못했을 수 있습니다. 실제 장바구니를 확인해주세요.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Americano')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    fireEvent.click(screen.getByRole('button', { name: '전체 비우기' }));
    fireEvent.click(await screen.findByRole('button', { name: '확인' }));
    expect(await screen.findByText('장바구니를 모두 비우지 못했을 수 있습니다. 투썸 응답이 늦습니다.')).toBeInTheDocument();
    expect(await screen.findByText('현재는 홍길동의 장바구니가 비어 있습니다.')).toBeInTheDocument();
  });

  test('15초마다 현재 대표 장바구니를 다시 확인한다', async () => {
    jest.useFakeTimers();
    repAPI.repGetCart.mockResolvedValue([]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);
    await act(async () => { await Promise.resolve(); });
    expect(repAPI.repGetCart).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(15000);
      await Promise.resolve();
    });

    await waitFor(() => expect(repAPI.repGetCart).toHaveBeenCalledTimes(2));
  });

  test('장바구니를 확인하지 못하면 0건으로 알리지 않고 15초 뒤에 한 번만 다시 조회한다', async () => {
    jest.useFakeTimers();
    repAPI.list.mockImplementation(async () => [{ id: 1, name: '홍길동', twosomeStatus: 'ACTIVE', statusReason: '사용 가능' }]);
    let finish;
    repAPI.repGetCart.mockRejectedValueOnce(new Error('TWOSOME_INTEGRATION_ERROR'))
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const onSummaryChange = jest.fn();
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} onSummaryChange={onSummaryChange} />);

    await pass(10);
    expect(onSummaryChange).toHaveBeenLastCalledWith('확인 못 함');
    expect(screen.getByText('확인 못 함').parentElement).toHaveTextContent(/^확인 못 함$/);
    expect(repAPI.repGetCart).toHaveBeenCalledTimes(1);

    await pass(10);
    expect(repAPI.repGetCart).toHaveBeenCalledTimes(2);
    expect(onSummaryChange).toHaveBeenLastCalledWith('확인 못 함'); // 다시 읽는 동안에도 빈 장바구니로 보이지 않는다
    expect(screen.queryByText(/장바구니가 비어 있습니다/)).not.toBeInTheDocument();

    await act(async () => finish([]));
    expect(onSummaryChange).toHaveBeenLastCalledWith('0건');
  });

  test('주문서를 다시 읽지 못해도 장바구니는 그대로 보여준다', async () => {
    jest.useFakeTimers();
    repAPI.repGetCart.mockResolvedValue([{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: 'Americano', qty: 1, price: 4500,
    }]);
    orderAPI.getToday.mockResolvedValueOnce([]).mockRejectedValue(new Error('HTTP error! status: 502'));
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    await pass(16);

    expect(screen.getByText('Americano')).toBeInTheDocument();
    expect(screen.getByText('오늘의 팀 주문서를 불러오지 못했습니다. 아래 건수는 최신이 아닐 수 있습니다.')).toBeInTheDocument();
  });

  test('대표 목록을 읽지 못하면 미등록으로 안내하지 않고 15초 뒤에 다시 확인한다', async () => {
    jest.useFakeTimers();
    repAPI.list.mockRejectedValueOnce(new Error('HTTP error! status: 502'));
    repAPI.repGetCart.mockResolvedValue([]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    await pass(1);
    expect(screen.getByText("대표 목록을 불러오지 못했습니다. '지금 새로고침'을 눌러 다시 확인해주세요.")).toBeInTheDocument();
    expect(screen.queryByText(/등록된 대표가 없습니다/)).not.toBeInTheDocument();

    await pass(15);
    expect(screen.getByText('현재는 홍길동의 장바구니가 비어 있습니다.')).toBeInTheDocument();
  });

  test('화면을 켜 둔 동안 매장이 열리면 안내도 바뀐다', async () => {
    jest.useFakeTimers();
    twosomeStoreAPI.getStoreInfo.mockResolvedValueOnce({ ordTime: '00:00 ~ 00:00' });
    repAPI.repGetCart.mockResolvedValue([]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    await pass(1);
    expect(screen.getByText('매장 닫힘 · 로컬 주문서만 저장 가능')).toBeInTheDocument();

    await pass(60);
    expect(screen.queryByText('매장 닫힘 · 로컬 주문서만 저장 가능')).not.toBeInTheDocument();
  });

  test('목록에 만료로 보여도 투썸 연동이 살아 있으면 PIN 확인만으로 장바구니를 다시 보여준다', async () => {
    const expired = { id: 3, name: '박주임', twosomeStatus: 'EXPIRED', statusReason: '세션 만료 · 다시 로그인 필요' };
    repAPI.list.mockResolvedValueOnce([expired])
      .mockResolvedValue([{ ...expired, twosomeStatus: 'ACTIVE', statusReason: '사용 가능' }]);
    repAPI.repGetCart.mockResolvedValue([]);
    repAPI.login.mockResolvedValue({ token: 'pin-token' });
    repAPI.twosomeSession.mockResolvedValue({ status: 'ACTIVE' });
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: '대표 로그인' }));
    fireEvent.change(screen.getByLabelText('PIN (숫자 6자리)'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: '다음' }));

    expect(await screen.findByText('현재는 박주임의 장바구니가 비어 있습니다.')).toBeInTheDocument();
    expect(screen.queryByLabelText('PIN (숫자 6자리)')).not.toBeInTheDocument();
  });

  test('금액이 없는 퍼스널 옵션도 펼쳐 볼 수 있다', async () => {
    repAPI.repGetCart.mockResolvedValue([{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: 'Americano', qty: 1, price: 4500, cstmAmt: 0, cstmCnt: 1,
    }]);
    twosomeStoreAPI.getCartCustomList.mockResolvedValue([{ name: '얼음 적게', price: 0, cnt: 1 }]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: '퍼스널 옵션 보기' }));

    expect(await screen.findByText('얼음 적게')).toBeInTheDocument();
  });

  test('부모가 제공한 대표와 주문은 다시 조회하지 않고 장바구니 요약만 전달한다', async () => {
    const nextOrders = [{ id: 1, twosomeMenuCode: 'A', cartReflectedAt: null }];
    const reps = [{ id: 1, name: '홍길동', twosomeStatus: 'ACTIVE', statusReason: '사용 가능' }];
    repAPI.repGetCart.mockResolvedValue([{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'A', menuNm: '아메리칸노', qty: 2, price: 4700,
    }]);
    const onOrdersChange = jest.fn();
    const onSummaryChange = jest.fn();

    render(<LiveCartPanel
      departmentId={1}
      onOrderClick={jest.fn()}
      orders={nextOrders}
      reps={reps}
      onOrdersChange={onOrdersChange}
      onSummaryChange={onSummaryChange}
    />);

    await waitFor(() => expect(onSummaryChange).toHaveBeenCalledWith('2건 · 9,400원'));
    expect(orderAPI.getToday).not.toHaveBeenCalled();
    expect(repAPI.list).not.toHaveBeenCalled();
    expect(onOrdersChange).not.toHaveBeenCalled();
    expect(screen.getByText('미반영 1건', { exact: false })).toBeInTheDocument();
  });

  test('총액에 퍼스널 옵션 금액을 수량만큼 더한다', async () => {
    repAPI.repGetCart.mockResolvedValue([
      { cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: '카페 라떼', qty: 2, price: 5200, cstmAmt: 1600 },
      { cartNo: 'c1', cartDtlNo: '2', menuCd: 'm2', menuNm: '얼그레이', qty: 1, price: 4900, cstmAmt: 0 },
    ]);
    const onSummaryChange = jest.fn();
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} onSummaryChange={onSummaryChange} />);

    expect(await screen.findByText(/18,500원/)).toBeInTheDocument();
    expect(onSummaryChange).toHaveBeenLastCalledWith('3건 · 18,500원');
  });

  test('가격을 받지 못한 항목은 옵션 금액도 총액에 넣지 않고 제외한 건수를 알린다', async () => {
    repAPI.repGetCart.mockResolvedValue([
      { cartNo: 'c1', cartDtlNo: '1', menuCd: 'm1', menuNm: '카페 라떼', qty: 2, price: null, cstmAmt: 1600 },
      { cartNo: 'c1', cartDtlNo: '2', menuCd: 'm2', menuNm: '얼그레이', qty: 1, price: 4900, cstmAmt: 0 },
    ]);
    const onSummaryChange = jest.fn();
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} onSummaryChange={onSummaryChange} />);

    expect(await screen.findByText('가격 확인 불가')).toBeInTheDocument();
    expect(onSummaryChange).toHaveBeenLastCalledWith('3건 · 4,900원 · 가격 미확인 2건 제외');
  });

  const reflectedOrders = [
    {
      id: 1, teamName: '홍길동', menuName: '아메리칸노', twosomeMenuCode: 'A', twosomeMenuMidCd: '01',
      variantMenuCd: 'VA', variantOpts: '010I', cstmInfo: null,
      cartReflectedAt: '2026-11-18T09:00:00', cartReflectedBy: 1,
    },
    {
      id: 2, teamName: '김대리', menuName: '카페라떼', twosomeMenuCode: 'B', twosomeMenuMidCd: '01',
      variantMenuCd: 'VB', variantOpts: '010H', cstmInfo: null,
      cartReflectedAt: '2026-11-18T09:00:00', cartReflectedBy: 1,
    },
  ];
  const activeReps = [{ id: 1, name: '홍길동', twosomeStatus: 'ACTIVE', statusReason: '사용 가능' }];
  const checkAll = () => screen.getAllByRole('checkbox').forEach((box) => fireEvent.click(box));

  test('실제 장바구니가 비어 있으면 반영 완료 주문을 화면에서 본 담김 시각과 함께 다시 담는다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    repAPI.repAddToCart.mockResolvedValue({ results: [
      { menuCd: 'A', success: true }, { menuCd: 'B', success: true },
    ] });
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={reflectedOrders} reps={activeReps}
      onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
    />);

    const readdButton = await screen.findByRole('button', { name: '장바구니에 없는 주문 2건 골라 담기' });
    expect(readdButton).toBeEnabled();
    fireEvent.click(readdButton);
    expect(screen.getByText('이미 결제한 주문은 고르지 마세요.')).toBeInTheDocument();
    checkAll();
    fireEvent.click(screen.getByRole('button', { name: '장바구니에 2건 다시 담기' }));

    await waitFor(() => expect(repAPI.repAddToCart).toHaveBeenCalledWith(1, [
      expect.objectContaining({ orderId: 1, cartReflectedAt: '2026-11-18T09:00:00', menuCd: 'A', variantMenuCd: 'VA', qty: 1 }),
      expect.objectContaining({ orderId: 2, cartReflectedAt: '2026-11-18T09:00:00', menuCd: 'B', variantMenuCd: 'VB', qty: 1 }),
    ]));
    expect(await screen.findByText('담기 결과: 성공 2건, 실패 0건.')).toBeInTheDocument();
  });

  test('부서를 바꾸면 새 부서의 대표를 읽을 때까지 이전 부서 대표를 보여주지 않는다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    const panel = (departmentId, reps) => <LiveCartPanel departmentId={departmentId} onOrderClick={jest.fn()} orders={[]} reps={reps} />;
    const { rerender } = render(panel(1, activeReps));
    await screen.findByText('현재는 홍길동의 장바구니가 비어 있습니다.');
    fireEvent.click(screen.getByRole('button', { name: '지금 새로고침' }));
    await waitFor(() => expect(repAPI.list).toHaveBeenCalledTimes(1));

    rerender(panel(2, null));

    expect(await screen.findByText('대표 목록 확인 중...')).toBeInTheDocument();
    expect(screen.queryByText(/홍길동/)).not.toBeInTheDocument();
  });

  test('부서나 대표를 바꾸면 이전 화면의 조회 실패 안내를 지우고 늦게 온 실패도 알리지 않는다', async () => {
    const failed = new Error('HTTP error! status: 502');
    const pending = () => new Promise(() => {});
    let failLate;
    repAPI.list.mockRejectedValueOnce(failed)
      .mockReturnValueOnce(new Promise((resolve, reject) => { failLate = reject; })).mockImplementation(pending);
    orderAPI.getToday.mockImplementation((departmentId) => (departmentId === 1 ? Promise.reject(failed) : pending()));
    repAPI.repGetCart.mockImplementation((id) => (id === 1 ? Promise.resolve([]) : id === 2 ? Promise.reject(failed) : pending()));
    const panel = (departmentId, ids) => <LiveCartPanel departmentId={departmentId} onOrderClick={jest.fn()}
      reps={ids.map((id) => ({ id, name: `대표${id}`, twosomeStatus: 'ACTIVE', statusReason: '사용 가능' }))} />;
    const department1 = panel(1, [1]);
    const department2 = panel(2, [2, 3]);
    const { rerender } = render(department1);
    const refresh = async () => {
      await screen.findByText('현재는 대표1의 장바구니가 비어 있습니다.');
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '지금 새로고침' })); });
    };
    await refresh();
    expect(await screen.findByText(/대표 목록을 불러오지 못했습니다/)).toBeInTheDocument();
    expect(await screen.findByText(/오늘의 팀 주문서를 불러오지 못했습니다/)).toBeInTheDocument();
    await refresh();

    rerender(department2);
    expect(await screen.findByText(/장바구니 조회에 실패했습니다/)).toBeInTheDocument();
    expect(screen.queryByText(/오늘의 팀 주문서를 불러오지 못했습니다/)).not.toBeInTheDocument();
    await act(async () => failLate(failed));
    expect(screen.queryByText(/대표 목록을 불러오지 못했습니다/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '장바구니 대표' }));
    fireEvent.click(await screen.findByRole('option', { name: /대표3/ }));
    expect(await screen.findByText('장바구니 확인 중...')).toBeInTheDocument();
    expect(screen.queryByText(/장바구니 조회에 실패했습니다/)).not.toBeInTheDocument();
  });

  test('담지 못했거나 확인이 필요한 메뉴는 사유를 알린다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    repAPI.repAddToCart.mockResolvedValue({ results: [
      { menuCd: 'A', success: true, message: null },
      { menuCd: 'B', menuNm: '카페라떼', success: false, message: '판매가 중단된 메뉴입니다.' },
      { menuCd: 'C', menuNm: '녹차', success: true, message: '담았지만 가격을 확인하지 못했습니다.' },
    ] });
    const pendingOrders = [...reflectedOrders, { ...reflectedOrders[0], id: 3, twosomeMenuCode: 'C' }]
      .map((order) => ({ ...order, cartReflectedAt: null, cartReflectedBy: null }));
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={pendingOrders} reps={activeReps}
      onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
    />);

    const bulkButton = await screen.findByRole('button', { name: '미반영 주문을 홍길동 장바구니에 일괄 담기' });
    await waitFor(() => expect(bulkButton).toBeEnabled());
    fireEvent.click(bulkButton);

    expect(await screen.findByText('담기 결과: 성공 2건, 실패 1건 (카페라떼: 판매가 중단된 메뉴입니다., 녹차: 담았지만 가격을 확인하지 못했습니다.).')).toBeInTheDocument();
    expect(mockTracker.refreshNonce).toBe(1);
    expect(repAPI.repAddToCart).toHaveBeenCalledWith(1, [
      expect.objectContaining({ orderId: 1, menuCd: 'A' }), expect.objectContaining({ orderId: 2, menuCd: 'B' }),
      expect.objectContaining({ orderId: 3, menuCd: 'C' }),
    ]);
  });

  test('일괄 담기의 결과를 받지 못하면 실패로 단정하지 않고 장바구니와 주문서를 다시 읽는다', async () => {
    const pendingOrders = reflectedOrders.map((order) => ({ ...order, cartReflectedAt: null, cartReflectedBy: null }));
    const onOrdersChange = jest.fn();
    repAPI.repGetCart.mockResolvedValueOnce([]).mockResolvedValue([
      { cartNo: 'c1', cartDtlNo: '1', menuCd: 'A', menuNm: 'Americano', qty: 1, price: 4500 }]);
    repAPI.repAddToCart.mockRejectedValueOnce(new Error('Failed to fetch')).mockRejectedValue(Object.assign(
      new Error('TWOSOME_INTEGRATION_ERROR'), { detail: '투썸 응답이 늦습니다.' }));
    orderAPI.getToday.mockResolvedValue(reflectedOrders);
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={pendingOrders} reps={activeReps}
      onOrdersChange={onOrdersChange} onSummaryChange={jest.fn()}
    />);
    await screen.findByText('현재는 홍길동의 장바구니가 비어 있습니다.');

    const bulkButton = screen.getByRole('button', { name: '미반영 주문을 홍길동 장바구니에 일괄 담기' });
    fireEvent.click(bulkButton);

    expect(await screen.findByText('일괄 담기를 마치지 못했을 수 있습니다. 실제 장바구니를 확인해주세요.')).toBeInTheDocument();
    expect(await screen.findByText('Americano')).toBeInTheDocument();
    expect(onOrdersChange).toHaveBeenLastCalledWith(reflectedOrders);
    expect(repAPI.list).toHaveBeenCalled(); // 대표 로그인이 끊긴 것일 수 있어 연동 상태도 다시 읽는다

    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    fireEvent.click(bulkButton);
    expect(await screen.findByText('일괄 담기를 마치지 못했을 수 있습니다. 투썸 응답이 늦습니다.')).toBeInTheDocument();
  });

  test('다시 담기를 확인하는 사이 그 주문이 장바구니에 담기면 중복 담기를 중단한다', async () => {
    repAPI.repGetCart.mockResolvedValue([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{
      cartNo: 'c1', cartDtlNo: '1', menuCd: 'VA', upMenuCd: 'A', menuNm: '아메리칸노', qty: 1, price: 4700,
    }]);
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={reflectedOrders} reps={activeReps}
      onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
    />);

    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 2건 골라 담기' }));
    checkAll();
    fireEvent.click(screen.getByRole('button', { name: '장바구니에 2건 다시 담기' }));

    expect(await screen.findByText('확인하는 사이 장바구니나 주문이 바뀌어 다시 담기를 중단했습니다. 현재 항목을 먼저 확인해주세요.')).toBeInTheDocument();
    expect(repAPI.repAddToCart).not.toHaveBeenCalled();
  });

  const [americano, latte] = reflectedOrders;
  const cartLine = (menuCd, extra) => ({
    cartNo: 'c1', cartDtlNo: menuCd, menuCd, upMenuCd: menuCd.slice(1), menuNm: `장바구니 ${menuCd}`, qty: 1, price: 4700, ...extra,
  });
  const renderReflected = (orders) => render(<LiveCartPanel
    departmentId={1} onOrderClick={jest.fn()} orders={orders} reps={activeReps}
    onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
  />);

  test('장바구니에서 일부만 지워졌으면 없는 주문만 다시 담는다', async () => {
    repAPI.repGetCart.mockResolvedValue([cartLine('VB'), cartLine('VA', { menuOptVal: '010H' })]); // 핫만 남음
    repAPI.repAddToCart.mockResolvedValue({ results: [{ menuCd: 'A', success: true }] });
    renderReflected([
      { ...americano, variantMenuCd: null }, latte,
      { ...americano, id: 3, cartReflectedAt: null, cartReflectedBy: null },
    ]);

    // 아직 담지 않은 주문이 있어도 일괄 담기와 따로 고를 수 있다
    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 1건 골라 담기' }));
    expect(screen.queryByRole('checkbox', { name: /카페라떼/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: '아메리칸노 · 홍길동' }));
    fireEvent.click(screen.getByRole('button', { name: '장바구니에 1건 다시 담기' }));

    await waitFor(() => expect(repAPI.repAddToCart).toHaveBeenCalledWith(1, [
      expect.objectContaining({ orderId: 1, cartReflectedAt: '2026-11-18T09:00:00', opts: ['010I'] }),
    ]));
  });

  test('같은 메뉴는 퍼스널 옵션 유무로 구분하고 고른 주문만 다시 담는다', async () => {
    repAPI.repGetCart.mockResolvedValue([cartLine('VA', { cstmCnt: 1, cstmAmt: 600 })]);
    repAPI.repAddToCart.mockResolvedValue({ results: [{ menuCd: 'A', success: true }] });
    renderReflected([
      americano,
      { ...americano, id: 3, teamName: '김대리', personalOption: '아이스 | 샷 추가 1', cstmInfo: '[{"CSTM_ORD_CNT":1}]' },
      { ...americano, id: 4, teamName: '박주임', personalOption: '아이스' },
    ]);

    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 2건 골라 담기' }));
    expect(screen.queryByRole('checkbox', { name: /김대리/ })).not.toBeInTheDocument();
    // 문자열로 넘기면 목록이 한 줄로 자르므로 Text 인지까지 본다
    expect(screen.getByText('아메리칸노 · 박주임')).toHaveClass('astryx-text');
    expect(screen.getByText('아이스')).toHaveClass('astryx-text');
    // 결제한 주문이 섞일 수 있어 미리 고르지 않는다
    expect(screen.getByRole('checkbox', { name: '아메리칸노 · 홍길동' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: '장바구니에 0건 다시 담기' })).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(screen.getByRole('checkbox', { name: '아메리칸노 · 박주임' }));
    fireEvent.click(screen.getByRole('button', { name: '장바구니에 1건 다시 담기' }));

    await waitFor(() => expect(repAPI.repAddToCart).toHaveBeenCalledWith(1, [expect.objectContaining({ orderId: 4 })]));
  });

  test('같은 음료가 여럿이면 퍼스널 옵션 금액이 같은 주문, 나중에 담은 주문 순서로 담긴 것으로 본다', async () => {
    repAPI.repGetCart.mockResolvedValue([
      cartLine('VA'), cartLine('VA', { cartDtlNo: '2', cstmCnt: 2, cstmAmt: 1200 }), cartLine('VB', { cstmCnt: 1 }),
    ]);
    const later = '2026-11-18T14:00:00';
    renderReflected([
      americano, // 결제했지만 연결하지 못한 앞선 주문
      { ...americano, id: 3, teamName: '박주임', cartReflectedAt: later },
      {
        ...americano, id: 4, teamName: '이과장',
        cstmInfo: '[{"CSTM_ORD_AMT":250,"CSTM_ORD_CNT":2},{"CSTM_ORD_AMT":700,"CSTM_ORD_CNT":0}]',
      },
      { ...americano, id: 5, teamName: '김대리', cartReflectedAt: later, cstmInfo: '[{"CSTM_ORD_AMT":600,"CSTM_ORD_CNT":1}]' },
      { ...latte, cstmInfo: '[{"CSTM_ORD_CNT":0}]' }, // 0원 옵션
      { ...latte, id: 6, teamName: '최사원', cartReflectedAt: later },
    ]);

    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 3건 골라 담기' }));
    ['아메리칸노 · 홍길동', '아메리칸노 · 김대리', '카페라떼 · 최사원'].forEach((name) => {
      expect(screen.getByRole('checkbox', { name })).toBeInTheDocument();
    });
  });

  test('모두 담겨 있거나 구분하기 어렵거나 장바구니를 못 읽으면 다시 담기를 권하지 않는다', async () => {
    repAPI.repGetCart.mockResolvedValue([
      cartLine('VA', { qty: 2 }), // 같은 메뉴 2개. 퍼스널 옵션 건수를 받지 못해도 담긴 것으로 본다
      cartLine('VB', { menuOptVal: '010H' }), // 변형 코드 없이 저장된 주문은 기본 코드와 옵션으로 찾는다
    ]);
    renderReflected([
      americano,
      { ...americano, id: 3, cstmInfo: '[{"CSTM_ORD_CNT":1}]' },
      { ...latte, variantMenuCd: null },
    ]);

    expect(screen.queryByRole('button', { name: /장바구니에 없는 주문/ })).not.toBeInTheDocument(); // 첫 확인 전
    expect(await screen.findByText('장바구니 VA')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /장바구니에 없는 주문/ })).not.toBeInTheDocument();

    repAPI.repGetCart.mockRejectedValue(new Error('TWOSOME_ERROR'));
    fireEvent.click(screen.getByRole('button', { name: '지금 새로고침' }));
    expect(await screen.findByText(/장바구니 조회에 실패했습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /장바구니에 없는 주문/ })).not.toBeInTheDocument();
  });

  test.each([
    ['수량을', { qty: 0 }],
    ['메뉴 코드를', { menuCd: null }],
    ['기본 메뉴 코드를', { menuCd: 'A', upMenuCd: null, menuOptVal: '010I' }],
  ])('장바구니에서 %s 읽지 못한 음료를 없는 주문이라고 하지 않는다', async (_, unreadable) => {
    repAPI.repGetCart.mockResolvedValue([cartLine('VA', unreadable)]);
    renderReflected([{ ...americano, variantMenuCd: null }]);

    expect(await screen.findByText('장바구니 VA')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /장바구니에 없는 주문/ })).not.toBeInTheDocument();
  });

  test('다시 담을 주문을 고르는 사이 대표가 바뀌면 창을 닫는다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    const props = { departmentId: 1, orders: reflectedOrders, onOrderClick: jest.fn(), onOrdersChange: jest.fn(), onSummaryChange: jest.fn() };
    const { rerender } = render(<LiveCartPanel {...props} reps={activeReps} />);
    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 2건 골라 담기' }));
    expect(screen.getByRole('checkbox', { name: '아메리칸노 · 홍길동' })).toBeInTheDocument();

    rerender(<LiveCartPanel {...props} reps={[{ ...activeReps[0], id: 2, name: '김대리' }]} />);

    await waitFor(() => expect(screen.queryByRole('checkbox', { name: '아메리칸노 · 홍길동' })).not.toBeInTheDocument());
  });

  test('실제 주문과 연결된 미취소 항목은 다시 담기 대상에서 제외한다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    const paidOrders = reflectedOrders.map((order) => ({
      ...order, externalOrderId: 99, externalOrderNo: 'TPSO-ORDER', externalOrderStatus: '60',
    }));
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={paidOrders} reps={activeReps}
      onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
    />);

    expect(await screen.findByText(/실제 주문 연결 2건/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /장바구니에 없는 주문/ })).not.toBeInTheDocument();
  });

  test('누가 담았든 선택한 대표에게 마지막으로 담긴 시각을 결제 추적에 넘긴다', async () => {
    jest.useFakeTimers();
    repAPI.repGetCart.mockResolvedValue([]);
    render(<LiveCartPanel departmentId={1} onOrderClick={jest.fn()} />);
    await pass(1);
    expect(mockTracker.lastReflectedAt).toBeUndefined();

    const [first, second] = reflectedOrders;
    orderAPI.getToday.mockResolvedValue([
      { ...first, cartReflectedAt: '2026-11-18T09:05:00' },
      { ...second, cartReflectedAt: '2026-11-18T09:01:00' },
      { ...second, id: 3, cartReflectedAt: '2026-11-18T09:09:00', cartReflectedBy: 2 },
    ]);
    await pass(15);
    expect(mockTracker.lastReflectedAt).toBe('2026-11-18T09:05:00');
  });

  test('같은 기본 메뉴가 섞여도 요청 순서대로 결과를 알린다', async () => {
    repAPI.repGetCart.mockResolvedValue([]);
    repAPI.repAddToCart.mockResolvedValue({ results: [
      { menuCd: 'A', success: false }, { menuCd: 'A', success: true },
    ] });
    const sameMenuOrders = reflectedOrders.map((order) => ({ ...order, twosomeMenuCode: 'A' }));
    render(<LiveCartPanel
      departmentId={1} onOrderClick={jest.fn()} orders={sameMenuOrders} reps={activeReps}
      onOrdersChange={jest.fn()} onSummaryChange={jest.fn()}
    />);

    fireEvent.click(await screen.findByRole('button', { name: '장바구니에 없는 주문 2건 골라 담기' }));
    checkAll();
    fireEvent.click(screen.getByRole('button', { name: '장바구니에 2건 다시 담기' }));

    expect(await screen.findByText('담기 결과: 성공 1건, 실패 1건 (아메리칸노).')).toBeInTheDocument();
  });
});
