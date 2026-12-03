import React from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const CustomModal = ({ 
  isOpen, 
  title, 
  onClose, 
  onConfirm, 
  confirmText = "确定", 
  confirmColor = "bg-blue-600", 
  maxWidth = "max-w-sm",
  confirmDisabled = false,
  children 
}) => {
  if (!isOpen) return null;
  return createPortal(
    <div 
      className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-center justify-center p-5 animate-in fade-in duration-200 cursor-pointer"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div 
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col rounded-[32px] shadow-2xl bg-white dark:bg-[#1C1C1E] text-gray-900 dark:text-white animate-in zoom-in-95 duration-300 border border-black/5 dark:border-white/5 relative cursor-default`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-5 md:p-6 border-b border-black/5 dark:border-white/5 flex justify-between items-center shrink-0">
          <h3 className="font-black text-lg">{title}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 active:scale-90 transition-all"><X size={24} /></button>
        </div>
        <div className="p-5 md:p-6 overflow-y-auto flex-1">
          {children}
          <div className="flex gap-3 mt-6">
            <button onClick={onClose} className="flex-1 py-3.5 rounded-2xl bg-gray-100 dark:bg-white/5 font-bold text-sm active:scale-95 transition-transform">取消</button>
            <button 
              onClick={onConfirm} 
              disabled={confirmDisabled}
              className={`flex-1 py-3.5 rounded-2xl text-white font-bold text-sm shadow-lg active:scale-95 transition-all ${
                confirmDisabled ? 'opacity-40 cursor-not-allowed bg-gray-400 dark:bg-gray-600 shadow-none' : confirmColor
              }`}
            >
              {confirmText}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default CustomModal;
