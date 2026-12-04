import React, { useState, useEffect, useCallback } from 'react';
import { subscribeConfirmDialog } from '../utils/confirmDialog';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';
import './Toast.css';

export const ConfirmDialogContainer = () => {
    const [dialog, setDialog] = useState(null);

    useEffect(() => {
        const unsubscribe = subscribeConfirmDialog((incoming) => {
            setDialog(incoming);
        });
        return unsubscribe;
    }, []);

    const handleClose = useCallback((confirmed) => {
        setDialog((current) => {
            if (current?.resolve) {
                current.resolve(Boolean(confirmed));
            }
            return null;
        });
    }, []);

    useEffect(() => {
        if (!dialog) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                handleClose(false);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [dialog, handleClose]);

    if (!dialog) return null;

    const isDanger = dialog.variant === 'danger';

    return (
        <div
            className="easylearn-confirm-backdrop"
            onClick={() => handleClose(false)}
            role="presentation"
        >
            <div
                className="easylearn-confirm-card"
                role="dialog"
                aria-modal="true"
                aria-labelledby="easylearn-confirm-title"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="easylearn-confirm-header">
                    <div className="easylearn-confirm-title-wrap">
                        <div className={`easylearn-confirm-icon ${isDanger ? 'danger' : 'primary'}`}>
                            {isDanger ? <AlertTriangle size={20} /> : <HelpCircle size={20} />}
                        </div>
                        <h3 id="easylearn-confirm-title">{dialog.title}</h3>
                    </div>

                    <button
                        type="button"
                        className="easylearn-confirm-close"
                        onClick={() => handleClose(false)}
                        aria-label="Đóng hộp thoại"
                    >
                        <X size={17} />
                    </button>
                </div>

                <div className="easylearn-confirm-body">
                    <p>{dialog.message}</p>
                </div>

                <div className="easylearn-confirm-footer">
                    <button
                        type="button"
                        className="easylearn-confirm-btn cancel"
                        onClick={() => handleClose(false)}
                    >
                        {dialog.cancelText}
                    </button>
                    <button
                        type="button"
                        className={`easylearn-confirm-btn ${isDanger ? 'danger' : 'primary'}`}
                        onClick={() => handleClose(true)}
                    >
                        {dialog.confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ConfirmDialogContainer;
