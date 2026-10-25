import type { ForwardRefExoticComponent, RefAttributes } from 'react';
import { WebView as NativeWebView, type WebViewProps } from 'react-native-webview';

/** The part of the web view this app calls. */
export type WebViewHandle = { injectJavaScript(script: string): void };

// react-native-webview 14 types its class as `Component<WebViewProps & undefined>`, which TypeScript 7 reduces to
// `never`, so no JSX use type-checks. This is the same component with its props typed.
export const WebView = NativeWebView as unknown as ForwardRefExoticComponent<WebViewProps & RefAttributes<WebViewHandle>>;
