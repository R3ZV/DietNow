import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { providerFutureFlags, routerFutureFlags, routes } from './routes';
import './index.css';

// Keep service workers out of HMR development; test installation with a build.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch((error: unknown) => {
      console.warn('DietNow offline support could not start.', error);
    });
  });
}

const router = createBrowserRouter(routes, { future: routerFutureFlags });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} future={providerFutureFlags} />
  </StrictMode>,
);
