import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { env } from './config/env';

function FoundationPage() {
  return (
    <main className="app-shell" data-api-base-url={env.apiBaseUrl}>
      <p className="eyebrow">OIBSIP — ONLINE PIZZA ORDERING</p>
      <h1>Customer application</h1>
      <p>Application foundation is ready. Feature implementation starts after the platform setup.</p>
    </main>
  );
}

function NotFoundPage() {
  return (
    <main className="app-shell">
      <p className="eyebrow">OIBSIP — ONLINE PIZZA ORDERING</p>
      <h1>Page not found</h1>
      <p>The requested page does not exist.</p>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<FoundationPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </BrowserRouter>
  );
}
