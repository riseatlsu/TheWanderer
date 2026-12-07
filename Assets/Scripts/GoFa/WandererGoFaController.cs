using UnityEngine;

namespace TheWanderer.GoFa
{
    // Reads and checks the Unity pose before handing it to the EGM thread.
    public sealed class WandererGoFaController : MonoBehaviour
    {
        private enum TargetMode { WandererPositionAndRotation, WandererPositionFixedRotation, FixedReferencePose }
        [Header("References")]
        [SerializeField] private GoFaCoordinateConverter coordinateConverter;
        [SerializeField] private EgmUdpTransport egmTransport;
        [Header("Control")]
        [SerializeField] private bool enableGoFaControl;
        [SerializeField] private bool transmitEgm;
        [SerializeField] private bool debugLogging;
        [SerializeField] private TargetMode targetMode = TargetMode.WandererPositionAndRotation;
        [Header("Reference Pose")]
        [SerializeField] private Vector3 fixedPositionMillimeters = new Vector3(0f, -500f, 400f);
        [SerializeField] private Vector3 fixedRotationEulerAbb = new Vector3(0f, 180f, 0f);
        [Header("Manual Workspace")]
        [SerializeField] private Vector3 minimumPositionMillimeters = new Vector3(-200f, -700f, 200f);
        [SerializeField] private Vector3 maximumPositionMillimeters = new Vector3(200f, -300f, 600f);
        [SerializeField] private Vector3 safetyMarginMillimeters;
        [Header("Orientation Limits (ABB Axes)")]
        [SerializeField] private bool restrictOrientation;
        [SerializeField] private Vector3 orientationReferenceEulerAbb = new Vector3(0f, 180f, 0f);
        [SerializeField, Range(0, 180)] private float maximumOrientationAngleDegrees;
        [Header("Diagnostics")]
        [SerializeField, Min(0.1f)] private float debugLogIntervalSeconds = 1f;
        public bool TargetInsideWorkspace { get; private set; }
        public bool ConfigurationChangeLatched { get; private set; }
        public bool TargetRejectionLatched { get; private set; }
        public string RejectionReason { get; private set; }
        public bool HoldingLastTarget { get; private set; }
        public GoFaTargetPose LastValidatedTarget { get; private set; }
        private bool hasValidatedTarget;
        private bool controlWasEnabled;
        private string activeConfiguration;
        private float nextDebugLogTimeSeconds;
        private string lastLoggedRejection;
        public GoFaConnectionState ConnectionState => egmTransport != null ? egmTransport.ConnectionState : GoFaConnectionState.Disabled;

        // A change to these settings requires re-arming before accepting a new target.
        private string ConfigurationKey => (coordinateConverter == null ? "missing" : coordinateConverter.ConfigurationKey) +
            (egmTransport == null ? "missing" : egmTransport.GetInstanceID().ToString()) + "|" + targetMode + "|" +
            fixedPositionMillimeters.ToString("R") + fixedRotationEulerAbb.ToString("R") +
            minimumPositionMillimeters.ToString("R") + maximumPositionMillimeters.ToString("R") +
            safetyMarginMillimeters.ToString("R") + restrictOrientation + orientationReferenceEulerAbb.ToString("R") +
            maximumOrientationAngleDegrees.ToString("R", System.Globalization.CultureInfo.InvariantCulture);

        private void LateUpdate()
        {
            if (egmTransport == null) { Reject("Assign an EGM transport."); return; }
            if (!enableGoFaControl)
            {
                StopControl();
                return;
            }
            if (!controlWasEnabled)
            {
                coordinateConverter?.ResetTrackingOrigin();
                controlWasEnabled = true;
                ConfigurationChangeLatched = false;
                TargetRejectionLatched = false;
                hasValidatedTarget = false;
                activeConfiguration = ConfigurationKey;
                egmTransport.SetTransmissionEnabled(false);
                egmTransport.ClearTarget();
            }
            egmTransport.SetListening(true);
            ObserveConfiguration();
            if (ConfigurationChangeLatched)
            {
                Reject("GoFa settings changed.");
            }
            else if (TargetRejectionLatched)
            {
                Reject(RejectionReason);
            }
            else if (!TryBuildTarget(out GoFaTargetPose target, out string error) || !TryValidateTarget(target, out error))
            {
                Reject(error);
            }
            else
            {
                LastValidatedTarget = target;
                hasValidatedTarget = true;
                TargetInsideWorkspace = true;
                HoldingLastTarget = false;
                RejectionReason = null;
                lastLoggedRejection = null;
                egmTransport.SetTarget(target);
            }
            // Send only after accepting a pose. A held pose must still pass the current checks.
            egmTransport.SetTransmissionEnabled(transmitEgm && hasValidatedTarget);
            if (debugLogging && Time.unscaledTime >= nextDebugLogTimeSeconds)
            {
                nextDebugLogTimeSeconds = Time.unscaledTime + debugLogIntervalSeconds;
                string feedback = egmTransport.TryGetFeedbackPose(out Vector3 feedbackPosition, out _)
                    ? $"{feedbackPosition} mm"
                    : "unavailable";
                Debug.Log($"GoFa EGM: {ConnectionState}, target accepted={TargetInsideWorkspace}, holding={HoldingLastTarget}, " +
                    $"settings changed={ConfigurationChangeLatched}, scale={coordinateConverter?.CalculatedScale} mm/unit, " +
                    $"last target={LastValidatedTarget.PositionMillimeters} mm, last feedback={feedback}, " +
                    $"reason={RejectionReason ?? egmTransport.LastError ?? "none"}", this);
            }
        }

        private void ObserveConfiguration()
        {
            if (activeConfiguration != ConfigurationKey) ConfigurationChangeLatched = true;
        }

        private void Reject(string error)
        {
            TargetRejectionLatched = true;
            RejectionReason = error + (error != null && error.Contains("re-enable") ? "" : " Disable control, review alignment, then re-enable to resume.");
            TargetInsideWorkspace = false;
            HoldingLastTarget = hasValidatedTarget && TryValidateTarget(LastValidatedTarget, out _);
            if (egmTransport != null)
            {
                if (HoldingLastTarget) egmTransport.SetTarget(LastValidatedTarget);
                else
                {
                    egmTransport.SetTransmissionEnabled(false);
                    egmTransport.ClearTarget();
                    hasValidatedTarget = false;
                }
            }
            if (debugLogging && error != lastLoggedRejection && Time.unscaledTime >= nextDebugLogTimeSeconds)
            {
                lastLoggedRejection = error;
                Debug.LogWarning($"GoFa EGM: {RejectionReason}", this);
            }
        }

        private bool TryBuildTarget(out GoFaTargetPose target, out string error)
        {
            target = default;
            error = null;
            if ((targetMode == TargetMode.FixedReferencePose || targetMode == TargetMode.WandererPositionFixedRotation) &&
                !GoFaWorkspaceValidator.IsFinite(fixedRotationEulerAbb))
            {
                error = "Enter finite angles for the fixed orientation.";
                return false;
            }
            if (targetMode == TargetMode.FixedReferencePose)
            {
                target = new GoFaTargetPose(fixedPositionMillimeters, Quaternion.Euler(fixedRotationEulerAbb).normalized);
                return true;
            }
            if (coordinateConverter == null) { error = "Assign a coordinate converter."; return false; }
            if (!coordinateConverter.TryConvert(out target, out error)) return false;
            if (targetMode == TargetMode.WandererPositionFixedRotation)
                target = target.WithRotation(Quaternion.Euler(fixedRotationEulerAbb).normalized);
            else if (targetMode != TargetMode.WandererPositionAndRotation)
            {
                error = "Unknown target mode.";
                return false;
            }
            return true;
        }

        private bool TryValidateTarget(GoFaTargetPose target, out string error)
        {
            Vector3 workspaceMinimum = minimumPositionMillimeters;
            Vector3 workspaceMaximum = maximumPositionMillimeters;
            Vector3 workspaceMargin = safetyMarginMillimeters;
            if (coordinateConverter != null && coordinateConverter.UsesWorkspaceCalibration)
            {
                GoFaWorkspaceCalibration calibration = coordinateConverter.Calibration;
                if (calibration == null) { error = "Set up workspace calibration first."; return false; }
                // Fixed and held targets must also pass the calibration checks.
                if (!calibration.TryCalculateScale(coordinateConverter.Mapping, out _, out error)) return false;
                workspaceMinimum = calibration.abbMinimumMillimeters;
                workspaceMaximum = calibration.abbMaximumMillimeters;
                workspaceMargin = calibration.safetyMarginMillimeters;
            }
            if (restrictOrientation && !GoFaWorkspaceValidator.IsFinite(orientationReferenceEulerAbb))
            {
                error = "Enter finite angles for the orientation reference.";
                return false;
            }
            return GoFaWorkspaceValidator.TryValidate(target, workspaceMinimum, workspaceMaximum, workspaceMargin, restrictOrientation,
                restrictOrientation ? Quaternion.Euler(orientationReferenceEulerAbb) : Quaternion.identity, maximumOrientationAngleDegrees, out error);
        }


        private void StopControl()
        {
            if (egmTransport != null)
            {
                egmTransport.SetTransmissionEnabled(false);
                egmTransport.ClearTarget();
                egmTransport.SetListening(false);
            }
            coordinateConverter?.ResetTrackingOrigin();
            controlWasEnabled = false;
            hasValidatedTarget = false;
            HoldingLastTarget = false;
            TargetInsideWorkspace = false;
            ConfigurationChangeLatched = false;
            TargetRejectionLatched = false;
            RejectionReason = null;
        }
        private void OnDisable()
        {
            StopControl();
        }
    }
}
