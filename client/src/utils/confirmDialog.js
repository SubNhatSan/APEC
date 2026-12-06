// Hệ thống Hộp thoại Xác nhận (Confirmation Modal) đồng bộ giao diện Positivus Light/Dark
const dialogListeners = new Set();

export const confirmDialog = (options = {}) => {
    const normalized = typeof options === 'string'
        ? { message: options }
        : options;

    return new Promise((resolve) => {
        const payload = {
            id: Date.now() + Math.random().toString(36).slice(2, 7),
            title: normalized.title || 'Xác nhận thao tác',
            message: normalized.message || 'Bạn có chắc chắn muốn thực hiện thao tác này?',
            confirmText: normalized.confirmText || 'Xác nhận',
            cancelText: normalized.cancelText || 'Hủy bỏ',
            variant: normalized.variant || 'primary', // 'danger' | 'primary'
            resolve
        };
        dialogListeners.forEach((fn) => fn(payload));
    });
};

export const subscribeConfirmDialog = (fn) => {
    dialogListeners.add(fn);
    return () => dialogListeners.delete(fn);
};

export default confirmDialog;
