import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import ExportDialog from './components/ExportDialog.vue';

// Create a mount point if it doesn't exist
let mountPoint = document.getElementById('vue-container');
if (!mountPoint) {
    mountPoint = document.createElement('div');
    mountPoint.id = 'vue-container';
    document.body.appendChild(mountPoint);
}

const app = createApp(ExportDialog);
app.use(ElementPlus);

// Mount the app and get the component instance
// Note: In Vue 3, app.mount returns the root component instance
const dialogInstance = app.mount('#vue-container');

// Expose a global API for main.js to use
window.ExportUI = {
    open: () => {
        dialogInstance.show();
    },
    onExport: (callback) => {
        // Listen to the 'export' event emitted by the component
        // Since we can't easily listen to events on the root instance from outside,
        // we'll patch the handleExport method or use a simple event bus pattern if needed.
        // A simpler way for this specific case: pass the callback to the component instance
        // But the component emits an event.

        // Let's use a custom event on the window or a simple callback registration
        // We'll modify the component slightly to emit a global event or we can just
        // attach a listener to the component's emit if we had access to the vnode.

        // Alternative: The component emits 'export'. We can capture it if we wrap it.
        // But since we mounted ExportDialog directly, `dialogInstance` is the proxy.
        // We can't easily add event listeners to it from here without changing how we mount.

        // Let's change the strategy slightly:
        // We will create a wrapper app or just use a global event bus.
        // Or, we can just assign the callback to the window and have the component call it?
        // No, let's keep the component as is (user provided).

        // Best approach for integration without changing component:
        // The component uses `emit('export', ...)`.
        // In Vue 3 `createApp(Component, props)`, we can pass `onExport` as a prop!
        // `emit('export')` will trigger `onExport` prop if passed.
    }
};

// Re-mount with the callback handling logic
app.unmount();
const appWithProps = createApp(ExportDialog, {
    onExport: (data) => {
        if (window.ExportUI._exportCallback) {
            window.ExportUI._exportCallback(data);
        }
    }
});
appWithProps.use(ElementPlus);
const instance = appWithProps.mount('#vue-container');

// Update the exposed API
window.ExportUI = {
    open: () => {
        instance.show();
    },
    setExportCallback: (cb) => {
        window.ExportUI._exportCallback = cb;
    }
};
