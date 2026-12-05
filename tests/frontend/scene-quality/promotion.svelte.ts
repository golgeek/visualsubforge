import { mount } from 'svelte';
import ReviewTiming from '../../../src/lib/timing/ReviewTiming.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { WorkspaceView } from '../../../src/lib/workspace/workspace-view.svelte';
import { WorkspaceActivity } from '../../../src/lib/workspace/workspace-activity.svelte';
import { defaultPreferences } from '../../../src/lib/client';
import { sceneSnapshotKey } from '../../../src/lib/quality/quality-display';
import { timingSnapshot } from '../provisional-scenes';

// The worker publication and the scene poll are deliberately separate controls.
export async function mountPromotion(host: HTMLElement) {
  const subtitles = new DocumentSession();
  await subtitles.command({ kind: 'status' });
  let notified = $state(false);
  const poll = document.createElement('button');
  poll.textContent = 'Deliver Full status';
  poll.onclick = () => {
    notified = true;
  };
  host.appendChild(poll);
  return mount(ReviewTiming, {
    target: host,
    props: {
      activity: new WorkspaceActivity(),
      view: new WorkspaceView(),
      subtitles,
      mediaSession: () => 1,
      scopeIds: () => null,
      previewIds: () => [1, 2, 3],
      context: () => 'unchanged-policy',
      sceneKey: () =>
        sceneSnapshotKey(timingSnapshot(notified ? 'checked' : 'partial')),
      enabled: () => true,
      previewEnabled: () => true,
      options: defaultPreferences.timingRepair,
      onoptions: () => {},
      onbusy: () => {},
      onpreview: () => {},
      onaccepted: () => {},
      onnavigate: () => {},
    },
  });
}
