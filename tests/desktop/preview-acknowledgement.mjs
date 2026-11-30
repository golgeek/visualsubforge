export function previewAcknowledged(media, session, document) {
  return (
    media.loaded &&
    !media.seeking &&
    media.videoOutputConfigured &&
    media.session === session &&
    (media.swapCounterAvailable === false || media.renderedFrames > 0) &&
    media.previewDocumentGeneration === document.generation &&
    media.previewDocumentRevision === document.revision
  );
}
