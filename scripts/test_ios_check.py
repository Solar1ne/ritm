from copy import deepcopy
import re
import unittest
from unittest.mock import call, patch

from ios_check import EXPECTED_CASES, ROOT, assert_completed, iphone_destination, temporary_iphone


def device(model, available=True):
    return {'deviceTypeIdentifier': 'com.apple.CoreSimulator.SimDeviceType.' + model, 'isAvailable': available}


class IPhoneDestinationTests(unittest.TestCase):
    def test_selects_supported_runtime_and_iphone_type_for_new_device(self):
        devices = {
            'com.apple.CoreSimulator.SimRuntime.iOS-18-9': [device('iPhone-16')],
            'com.apple.CoreSimulator.SimRuntime.iOS-18-10': [device('iPhone-17')],
            'com.apple.CoreSimulator.SimRuntime.iOS-26': [device('iPad-Pro'), device('iPhone-17', available=False)],
        }
        self.assertEqual(iphone_destination(devices), ('com.apple.CoreSimulator.SimDeviceType.iPhone-17',
                                                       'com.apple.CoreSimulator.SimRuntime.iOS-18-10'))

    def test_no_compatible_iphone(self):
        with self.assertRaisesRegex(ValueError, 'iOS 17'):
            iphone_destination({'com.apple.CoreSimulator.SimRuntime.iOS-16-4': [device('iPhone-14')]})

    @patch('ios_check.subprocess.run')
    @patch('ios_check.subprocess.check_output')
    def test_only_disposes_created_device_also_after_failed_run(self, create, run):
        owned = '304a91d7-1e6d-4df9-9a35-6ac9acb1ae35'
        create.return_value = owned.upper() + '\n'
        with self.assertRaisesRegex(RuntimeError, 'test failure'):
            with temporary_iphone('model', 'runtime') as result:
                self.assertEqual(result, owned)
                raise RuntimeError('test failure')
        command = create.call_args.args[0]
        self.assertEqual(command[:3], ['xcrun', 'simctl', 'create'])
        self.assertEqual(command[-2:], ['model', 'runtime'])
        self.assertEqual(run.call_args_list, [
            call(['xcrun', 'simctl', 'shutdown', owned], check=False, capture_output=True),
            call(['xcrun', 'simctl', 'delete', owned], check=True),
        ])


class XCTestEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.summary = dict(result='Passed', passedTests=len(EXPECTED_CASES), totalTestCount=len(EXPECTED_CASES), skippedTests=0, failedTests=0)
        self.cases = [{'nodeType': 'Test Case', 'nodeIdentifier': test + '()', 'result': 'Passed'}
                      for test in sorted(EXPECTED_CASES)]
        self.tests = {'testNodes': [{'nodeType': 'Test Plan', 'children': [
            {'nodeType': 'Test Suite', 'children': self.cases}]}]}

    def test_requires_named_product_scenarios(self):
        contents = (ROOT / 'mobile/ios/RhythmUITests/SharedDiaryTests.swift').read_text()
        source = {'SharedDiaryTests/' + method for method in re.findall(r'func (test\w+)\(', contents)}
        self.assertEqual(source, EXPECTED_CASES)
        assert_completed(self.summary, self.tests)

    def test_rejects_partial_empty_or_misleading_summary(self):
        for changes in [dict(passedTests=1), dict(totalTestCount=1), dict(skippedTests=1), dict(failedTests=1), dict(result='Failed')]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                assert_completed(self.summary | changes, self.tests)
        with self.assertRaises(ValueError):
            assert_completed(self.summary | dict(passedTests=0), {'testNodes': []})

    def test_rejects_skipped_failed_duplicate_and_missing_named_test(self):
        for changes in [dict(result='Skipped'), dict(result='Failed'), dict(result='Expected Failure'),
                        dict(nodeIdentifier=self.cases[1]['nodeIdentifier']), dict(nodeIdentifier='Other/test()')]:
            tree = deepcopy(self.tests)
            tree['testNodes'][0]['children'][0]['children'][0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                assert_completed(self.summary, tree)
