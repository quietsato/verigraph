import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@xyflow/react/dist/style.css';
import './styles/app.css';
import { App } from './App.tsx';
import { CodeWrapProvider } from './components/CodeWrapContext.tsx';
import { CurrencyProvider } from './components/CurrencyContext.tsx';
import { InputModeProvider } from './components/InputModeContext.tsx';
import { I18nProvider } from './i18n/I18nContext.tsx';
import { ThemeProvider } from './theme/ThemeContext.tsx';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <I18nProvider>
      <ThemeProvider>
        <CodeWrapProvider>
          <CurrencyProvider>
            <InputModeProvider>
              <App />
            </InputModeProvider>
          </CurrencyProvider>
        </CodeWrapProvider>
      </ThemeProvider>
    </I18nProvider>
  </StrictMode>,
);
