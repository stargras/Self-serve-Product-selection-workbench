import { Route, Routes } from 'react-router-dom';

import SelectionWorkbench from './pages/selection-workbench/SelectionWorkbench';
import NotFound from './pages/NotFound/NotFound';

const RoutesComponent = () => {
  return (
    <Routes>
      <Route index element={<SelectionWorkbench />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
};

export default RoutesComponent;
