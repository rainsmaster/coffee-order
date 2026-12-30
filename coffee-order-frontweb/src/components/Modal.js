import React from 'react';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { Layout, LayoutContent } from '@astryxdesign/core/Layout';
import { VStack } from '@astryxdesign/core/VStack';

// purpose="form" 이면 창 바깥을 눌러도 닫히지 않는다. 입력하는 창에 쓴다
const Modal = ({ isOpen, onClose, title, purpose = 'info', children }) => {
  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) onClose();
  };

  return (
    <Dialog isOpen={isOpen} onOpenChange={handleOpenChange} width={500} purpose={purpose}>
      <Layout
        header={<DialogHeader title={title} onOpenChange={handleOpenChange} />}
        content={<LayoutContent><VStack gap={3} width="100%">{children}</VStack></LayoutContent>}
      />
    </Dialog>
  );
};

export default Modal;
