use super::*;
use crate::quality_check::{Key, TimingMetricRequest};
use vsf_application::quality::timing_metrics::{Context, Measurement};

pub(super) struct Prepared {
    pub(super) key: Key,
    cue_id: CueId,
    context: Arc<Context>,
}

impl Documents {
    pub(crate) fn timing_metrics(&self, request: TimingMetricRequest) -> Result<Measurement> {
        let id = CueId(request.cue_id.get());
        let start = Milliseconds::new(request.start_ms.get())?;
        let end = Milliseconds::new(request.end_ms.get())?;
        let (key, document, format, quality) = {
            let store = self.0.lock().map_err(|_| "Document state unavailable")?;
            let key = store.quality_key()?;
            if key.generation != request.generation || key.revision != request.revision {
                return Err("Subtitles changed during timing preview".into());
            }
            if let Some(prepared) = store
                .timing_metrics
                .as_ref()
                .filter(|entry| entry.key == key && entry.cue_id == id)
            {
                let context = prepared.context.clone();
                drop(store);
                let metric = context.measure(start, end).map_err(|e| e.to_string())?;
                self.check_timing_metric_key(key)?;
                return Ok(metric);
            }
            let loaded = store.loaded.as_ref().ok_or("Open subtitles first")?;
            let format = loaded.source().format();
            (
                key,
                loaded.editor.document().clone(),
                format,
                store.quality.capture(format),
            )
        };
        let context = Arc::new(
            Context::prepare_with_algorithm(
                &document,
                id,
                format,
                quality.evaluation().profile.speed_basis,
                quality.evaluation().profile.text_algorithm,
            )
            .map_err(|e| e.to_string())?,
        );
        let metric = context.measure(start, end).map_err(|e| e.to_string())?;
        let mut store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if store.quality_key()? != key {
            return Err("Subtitles or quality profile changed during timing preview".into());
        }
        store.timing_metrics = Some(Prepared {
            key,
            cue_id: id,
            context,
        });
        Ok(metric)
    }

    fn check_timing_metric_key(&self, key: Key) -> Result<()> {
        let store = self.0.lock().map_err(|_| "Document state unavailable")?;
        if store.quality_key()? != key {
            return Err("Subtitles or quality profile changed during timing preview".into());
        }
        Ok(())
    }
}
