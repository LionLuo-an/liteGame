import React from 'react';

const SubPageWrapper = ({ isDark, children }) => {
  return (
    <div className="app-surface fixed inset-0 z-[100] flex flex-col">
      <div className="flex-1 overflow-y-auto no-scrollbar relative">
        {children}
      </div>
    </div>
  );
};

export default SubPageWrapper;
