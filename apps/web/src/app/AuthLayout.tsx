import { Box } from '@mantine/core';
import type { ReactNode } from 'react';
import { Outlet } from 'react-router';

import { GateHeadProvider, ProductMark, ServersButton, Toasts } from '../components/index.js';

export function AuthLayout(): ReactNode {
  return (
    <Box component="main" p="md">
      <div className="rumo-gate-top" data-head>
        <ProductMark />
        <ServersButton />
      </div>
      <GateHeadProvider value>
        <Outlet />
      </GateHeadProvider>
      <Toasts />
    </Box>
  );
}
