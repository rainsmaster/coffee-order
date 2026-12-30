import React, { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList';
import { RadioList, RadioListItem } from '@astryxdesign/core/RadioList';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import Modal from './Modal';

const renderOrder = (menuName, option) => (
  <VStack gap={0}>
    <Text weight="semibold">{menuName}</Text>
    {option && <Text type="supporting">{option}</Text>}
  </VStack>
);

const OrderChangeModal = ({
  isOpen,
  onClose,
  onConfirm,
  onAdd,
  teamName,
  existingOrders = [],
  selectedExistingId,
  onSelectExisting,
  newOrder,
  loading = false,
}) => {
  const [action, setAction] = useState(''); // 누른 단추에만 진행 표시를 한다
  const existingOrder = existingOrders.find((order) => order.id === Number(selectedExistingId)) || existingOrders[0];
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={`${teamName || ''}님은 오늘 이미 주문했습니다`}>
      <Text as="p">메뉴를 변경하시겠습니까? 아니면 메뉴를 추가하시겠습니까?</Text>
      {existingOrders.length > 1 && (
        <RadioList
          label="변경할 기존 주문"
          value={String(existingOrder?.id || '')}
          onChange={(value) => onSelectExisting(Number(value))}
          isDisabled={loading}
        >
          {existingOrders.map((order) => (
            <RadioListItem
              key={order.id}
              value={String(order.id)}
              label={order.menuName}
              description={order.personalOption}
            />
          ))}
        </RadioList>
      )}
      <MetadataList>
        {existingOrders.length === 1 && (
          <MetadataListItem label="기존 주문">{renderOrder(existingOrder.menuName, existingOrder.personalOption)}</MetadataListItem>
        )}
        <MetadataListItem label="새 주문">{renderOrder(newOrder?.menuName, newOrder?.option)}</MetadataListItem>
      </MetadataList>
      <Text type="supporting">메뉴 변경을 선택하면 장바구니에 담아 둔 기존 메뉴도 뺍니다. 메뉴 추가를 선택하면 기존 주문을 그대로 두고 한 건 더 저장합니다.</Text>
      <HStack gap={2} justify="end" wrap="wrap" width="100%">
        <Button label="취소" variant="secondary" onClick={onClose} isDisabled={loading} />
        <Button label="메뉴 변경" variant="secondary" onClick={() => { setAction('change'); onConfirm(existingOrder); }} isDisabled={loading || !existingOrder} isLoading={loading && action === 'change'} />
        <Button label="메뉴 추가" variant="primary" onClick={() => { setAction('add'); onAdd(); }} isDisabled={loading} isLoading={loading && action === 'add'} />
      </HStack>
    </Modal>
  );
};

export default OrderChangeModal;
