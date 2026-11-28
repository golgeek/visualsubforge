"""Offline controls for WMI/WinEvent correlation. Hosted controls exercise the APIs."""
import unittest

from windows_console import child_observation, process_tree, summarize


def start(pid, parent, image, time):
    return dict(kind='start', pid=pid, parent=parent, image=image, time=time)


def stop(pid, time):
    return dict(kind='exit', pid=pid, time=time)


def show(pid, time):
    return dict(kind='show', pid=pid, time=time, visible=True, windowClass='ConsoleWindowClass')


class ConsoleEvidence(unittest.TestCase):
    def test_attributes_host_window_across_unordered_delivery_and_pid_reuse(self):
        events = [start(1, 0, 'gui.exe', 1), start(2, 1, 'ffprobe.exe', 2),
                  start(3, 2, 'conhost.exe', 3), show(3, 4), stop(3, 5), stop(2, 6),
                  start(3, 99, 'unrelated.exe', 7), show(3, 8), stop(1, 9)]
        tree = process_tree(list(reversed(events)), 1)
        seen = child_observation(tree, tree[1])
        self.assertEqual(seen['console_host_pids'], [3])
        self.assertEqual(seen['console_window_events'], [show(3, 4)])
        self.assertTrue(seen['visible'])

    def test_windowless_hosts_pass_for_negative_control_and_analysis_children(self):
        events = [start(1, 0, 'pythonw.exe', 1), start(2, 1, 'ffprobe.exe', 2),
                  start(3, 2, 'conhost.exe', 3), show(3, 4), stop(2, 5),
                  start(4, 0, 'pythonw.exe', 6), start(5, 4, 'ffprobe.exe', 7),
                  start(6, 5, 'conhost.exe', 8), stop(5, 9),
                  start(7, 0, 'gui.exe', 10), start(8, 7, 'ffprobe.exe', 11),
                  start(9, 8, 'conhost.exe', 12), stop(8, 13),
                  start(10, 7, 'ffmpeg.exe', 14), stop(10, 15), stop(7, 16), stop(9, 17)]
        controls = {'positive': dict(pid=1, child=2, elapsed_ns=200_000_000),
                    'negative': dict(pid=4, child=5)}
        result = summarize(events, controls, dict(pid=7))
        self.assertEqual(result['problems'], [])
        for entry in [result['controls']['negative']['observation'], result['analysis_children'][0]]:
            self.assertEqual((entry['console_host_count'], entry['console_window_event_count']), (1, 0))
        events.append(show(9, 12))
        self.assertIn('Analysis child recorded console window events',
                      summarize(events, controls, dict(pid=7))['problems'])

    def test_missing_trace_evidence_cannot_pass_as_no_windows(self):
        result = summarize([], {'positive': dict(pid=1, child=2),
                                'negative': dict(pid=3, child=4)}, dict(pid=5))
        self.assertEqual(len(result['problems']), 4)
