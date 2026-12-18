(function exposeClientTools(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PetClientTools = api;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  'use strict';

  const CLIENT_TOOLS = Object.freeze([
    Object.freeze({
      id: 'move',
      action: 'grab',
      label: '移动',
      icon: 'move',
      instruction: '按住宠物自由移动'
    }),
    Object.freeze({
      id: 'slingshot',
      action: 'slingshot',
      label: '弹弓',
      icon: 'slingshot',
      instruction: '向后拖动宠物瞄准，松开发射'
    }),
    Object.freeze({
      id: 'punch',
      action: 'punch',
      label: '捶打',
      icon: 'punch',
      instruction: '点击宠物锤一下'
    }),
    Object.freeze({
      id: 'heart',
      action: 'heart',
      label: '爱心',
      icon: 'heart',
      instruction: '点击宠物送爱心'
    })
  ]);

  const DEFAULT_CLIENT_TOOL_ID = 'move';

  function toolById(id) {
    return CLIENT_TOOLS.find((tool) => tool.id === id) || null;
  }

  function isClientToolId(id) {
    return CLIENT_TOOLS.some((tool) => tool.id === id);
  }

  function actionForToolId(id) {
    const tool = toolById(id);
    return tool ? tool.action : null;
  }

  function publicToolDescriptor(tool) {
    return {
      id: tool.id,
      label: tool.label,
      icon: tool.icon,
      instruction: tool.instruction
    };
  }

  return Object.freeze({
    CLIENT_TOOLS,
    DEFAULT_CLIENT_TOOL_ID,
    actionForToolId,
    isClientToolId,
    publicToolDescriptor,
    toolById
  });
});
