from copy import deepcopy
import re
import unittest
from unittest.mock import call, patch

from ios_check import (EXPECTED_CASES, ROOT, assert_completed, available_destinations, iphone_destination,
                       simulator_sdk_versions, temporary_iphone)


CURRENT_ID = 'E60E0F56-3267-4D04-A12E-6645AD9F21FC'
NEWER_ID = '092B2A05-7125-4888-B862-10BC43F105B9'
REJECTED_ID = '899104D2-8090-4D2F-A437-AB864F9B322B'


def device(model, udid, available=True):
    return {'deviceTypeIdentifier': 'com.apple.CoreSimulator.SimDeviceType.' + model,
            'udid': udid, 'isAvailable': available}


class IPhoneDestinationTests(unittest.TestCase):
    def test_active_sdk_and_scheme_destinations_outrank_newest_simctl_runtime(self):
        # Reproduce the hosted image with Xcode 16.4, SDK 18.5 and multiple newer runtimes.
        devices = {
            'com.apple.CoreSimulator.SimRuntime.iOS-18-5': [device('iPhone-16', CURRENT_ID.lower())],
            'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [device('iPhone-17', NEWER_ID)],
        }
        sdks = simulator_sdk_versions('iOS 18.5 -sdk iphoneos18.5\niOS Simulator 18.5 -sdk iphonesimulator18.5')
        listing = f"""Available destinations for the "Rhythm" scheme:
           {{ platform:iOS Simulator, arch:arm64, id:{CURRENT_ID}, OS:18.5, name:iPhone 16 }}
           {{ platform:iOS Simulator, arch:x86_64, id:{CURRENT_ID}, OS:18.5, name:iPhone 16 }}
           {{ platform:iOS Simulator, id:{NEWER_ID}, OS:26.2, name:Rhythm UI }}
           Ineligible destinations for the "Rhythm" scheme:
           {{ platform:iOS Simulator, id:{REJECTED_ID}, OS:26.2, name:iPhone 16 }}"""
        eligible = available_destinations(listing)
        self.assertEqual(eligible, {CURRENT_ID, NEWER_ID})
        self.assertEqual(iphone_destination(devices, sdks, eligible),
                         ('com.apple.CoreSimulator.SimDeviceType.iPhone-16', 'com.apple.CoreSimulator.SimRuntime.iOS-18-5'))
        self.assertEqual(iphone_destination(devices, sdks, {NEWER_ID})[1], 'com.apple.CoreSimulator.SimRuntime.iOS-26-2')

    def test_no_compatible_iphone_or_sdk(self):
        with self.assertRaisesRegex(ValueError, 'iOS 17'):
            iphone_destination({'com.apple.CoreSimulator.SimRuntime.iOS-16-4': [device('iPhone-14', CURRENT_ID)]},
                               {(18, 5)}, {CURRENT_ID})
        with self.assertRaisesRegex(ValueError, 'no iOS Simulator SDK'):
            simulator_sdk_versions('iOS 18.5 -sdk iphoneos18.5')

    @patch('ios_check.subprocess.run')
    @patch('ios_check.subprocess.check_output')
    def test_only_disposes_created_device_also_after_failed_run(self, create, run):
        owned = NEWER_ID
        create.return_value = owned + '\n'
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
