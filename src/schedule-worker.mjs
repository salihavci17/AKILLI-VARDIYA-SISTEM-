import { generateJointSchedule } from './scheduler.mjs';

let cancelled = false;

self.addEventListener('message', async ({ data }) => {
    if (data?.type === 'cancel') {
        cancelled = true;
        return;
    }
    if (data?.type !== 'generate') return;
    cancelled = false;
    try {
        const result = await generateJointSchedule(data.input, {
            onProgress: (progress) => {
                if (!cancelled) self.postMessage({ type: 'progress', ...progress });
            },
            shouldCancel: () => cancelled
        });
        if (cancelled) self.postMessage({ type: 'cancelled' });
        else self.postMessage({ type: 'result', ...result });
    } catch (error) {
        self.postMessage({
            type: 'error',
            message: error instanceof Error ? error.message : 'Vardiya planlanamadı.',
            diagnostics: []
        });
    }
});
