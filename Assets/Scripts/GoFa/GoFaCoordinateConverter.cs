using UnityEngine;

namespace TheWanderer.GoFa
{
    public sealed class GoFaCoordinateConverter : MonoBehaviour
    {
        public enum AxisMapping { GoFaReferenceModel, SameAxes }

        [Header("References")]
        [SerializeField] private Transform wandererTarget;
        [SerializeField] private Transform goFaBaseFrame;
        [Header("Workspace Calibration")]
        [Tooltip("Enable after entering measured bounds. Leave off to use the manual scale.")]
        [SerializeField] private bool useWorkspaceCalibration;
        [SerializeField] private GoFaWorkspaceCalibration calibration = new GoFaWorkspaceCalibration();
        [Header("Alignment")]
        [SerializeField] private AxisMapping axisMapping = AxisMapping.GoFaReferenceModel;
        [Tooltip("Millimeters per Unity unit in manual mode.")]
        [SerializeField, Min(0.0001f)] private float unityUnitsToMillimeters = 0.02f;
        [SerializeField] private Vector3 tcpRotationOffsetEulerAbb = new Vector3(0f, 180f, 0f);
        [Header("Manual Tracking")]
        [SerializeField] private bool centerWandererAtReferenceOnEnable = true;
        [SerializeField] private Vector3 referencePositionMillimeters = new Vector3(0f, -500f, 400f);

        public AxisMapping Mapping => axisMapping;
        public bool UsesWorkspaceCalibration => useWorkspaceCalibration;
        public GoFaWorkspaceCalibration Calibration => calibration;
        public Vector3 LastWorldPositionUnity { get; private set; }
        public Quaternion LastWorldRotationUnity { get; private set; } = Quaternion.identity;
        public Vector3 LastRelativePositionUnity { get; private set; }
        public Quaternion LastRelativeRotationUnity { get; private set; } = Quaternion.identity;
        public Vector3 LastTrackingDisplacementUnity { get; private set; }
        public Vector3 LastAxisMappedDisplacement { get; private set; }
        public float CalculatedScale { get; private set; }
        public bool CalibrationValid { get; private set; }
        public string LastError { get; private set; }
        public GoFaTargetPose LastTargetPose { get; private set; }
        private bool trackingOriginCaptured;
        private uint trackingOriginRevision;
        private Vector3 trackingOriginWorldPositionUnity;

        // Track settings and frame changes without including Wanderer's live pose.
        public string ConfigurationKey => JsonUtility.ToJson(this) + trackingOriginRevision +
            (goFaBaseFrame == null ? "missing" : goFaBaseFrame.rotation.ToString("R") +
            (!useWorkspaceCalibration && !centerWandererAtReferenceOnEnable
                ? goFaBaseFrame.worldToLocalMatrix.ToString("R") : ""));

        public void ResetTrackingOrigin()
        {
            trackingOriginCaptured = false;
            trackingOriginRevision++;
            LastTrackingDisplacementUnity = Vector3.zero;
        }

        public bool TryConvert(out GoFaTargetPose targetPose, out string error)
        {
            bool converted = TryConvertInternal(out targetPose, out error);
            LastError = error;
            return converted;
        }

        private bool TryConvertInternal(out GoFaTargetPose targetPose, out string error)
        {
            targetPose = default;
            CalibrationValid = false;
            error = null;
            if (wandererTarget == null || goFaBaseFrame == null)
            {
                error = "Assign the Wanderer target and GoFa base frame.";
                return false;
            }
            LastWorldPositionUnity = wandererTarget.position;
            LastWorldRotationUnity = wandererTarget.rotation;
            if (!GoFaWorkspaceValidator.IsFinite(LastWorldPositionUnity) ||
                !GoFaWorkspaceValidator.IsRotation(LastWorldRotationUnity) ||
                !GoFaWorkspaceValidator.IsRotation(goFaBaseFrame.rotation) ||
                !GoFaWorkspaceValidator.IsFinite(tcpRotationOffsetEulerAbb) ||
                (axisMapping != AxisMapping.SameAxes && axisMapping != AxisMapping.GoFaReferenceModel))
            {
                error = "Check the Unity pose, tool rotation abbOriginMillimeters, and axis mapping.";
                return false;
            }
            Quaternion inverseBaseRotation = Quaternion.Inverse(goFaBaseFrame.rotation);
            LastRelativeRotationUnity = inverseBaseRotation * LastWorldRotationUnity;
            Vector3 abbPositionMillimeters;
            if (useWorkspaceCalibration)
            {
                if (calibration == null)
                {
                    error = "Set up workspace calibration first.";
                    return false;
                }
                CalibrationValid = calibration.TryCalculateScale(axisMapping, out float scale, out error);
                CalculatedScale = scale;
                if (!CalibrationValid) return false;
                // Align the axes without applying the scene object's scale to the robot path.
                LastRelativePositionUnity = inverseBaseRotation * (LastWorldPositionUnity - calibration.wandererReferenceWorld);
                LastTrackingDisplacementUnity = LastRelativePositionUnity;
                LastAxisMappedDisplacement = GoFaWorkspaceCalibration.MapAxes(LastRelativePositionUnity, axisMapping);
                if (!calibration.TryMap(LastRelativePositionUnity, axisMapping, out abbPositionMillimeters, out _, out error)) return false;
            }
            else
            {
                CalculatedScale = unityUnitsToMillimeters;
                if (!GoFaWorkspaceValidator.IsFinite(CalculatedScale) || CalculatedScale <= 0 ||
                    !GoFaWorkspaceValidator.IsFinite(referencePositionMillimeters))
                {
                    error = "Enter a positive, finite manual scale and a finite reference position.";
                    return false;
                }
                LastRelativePositionUnity = goFaBaseFrame.InverseTransformPoint(LastWorldPositionUnity);
                Vector3 displacement = LastRelativePositionUnity;
                Vector3 abbOriginMillimeters = Vector3.zero;
                if (centerWandererAtReferenceOnEnable)
                {
                    if (!trackingOriginCaptured)
                    {
                        trackingOriginWorldPositionUnity = LastWorldPositionUnity;
                        trackingOriginCaptured = true;
                    }
                    displacement = inverseBaseRotation * (LastWorldPositionUnity - trackingOriginWorldPositionUnity);
                    abbOriginMillimeters = referencePositionMillimeters;
                }
                LastTrackingDisplacementUnity = displacement;
                LastAxisMappedDisplacement = GoFaWorkspaceCalibration.MapAxes(displacement, axisMapping);
                abbPositionMillimeters = abbOriginMillimeters + LastAxisMappedDisplacement * CalculatedScale;
                CalibrationValid = GoFaWorkspaceValidator.IsFinite(abbPositionMillimeters);
            }
            Quaternion rotation = UnityToAbbRotation(LastRelativeRotationUnity) * Quaternion.Euler(tcpRotationOffsetEulerAbb);
            if (!GoFaWorkspaceValidator.IsFinite(abbPositionMillimeters) || !GoFaWorkspaceValidator.IsRotation(rotation))
            {
                error = "The mapped position or orientation is invalid.";
                return false;
            }
            targetPose = new GoFaTargetPose(abbPositionMillimeters, rotation.normalized);
            LastTargetPose = targetPose;
            return true;
        }

        private Quaternion UnityToAbbRotation(Quaternion localRotation)
        {
            if (axisMapping == AxisMapping.SameAxes) return localRotation;
            Quaternion axisRotation = Quaternion.AngleAxis(90f, Vector3.right);
            return axisRotation * localRotation * Quaternion.Inverse(axisRotation);
        }

        private void OnDrawGizmosSelected()
        {
            if (!useWorkspaceCalibration || calibration == null || goFaBaseFrame == null ||
                !calibration.TryCalculateScale(axisMapping, out float scale, out _)) return;
            Matrix4x4 previousMatrix = Gizmos.matrix;
            Color previousColor = Gizmos.color;
            // Draw the usable robot workspace in Unity coordinates.
            Gizmos.matrix = Matrix4x4.TRS(calibration.wandererReferenceWorld, goFaBaseFrame.rotation, Vector3.one);
            Gizmos.color = Color.cyan;
            Gizmos.DrawWireCube((calibration.sourceMinimum + calibration.sourceMaximum) * 0.5f,
                calibration.sourceMaximum - calibration.sourceMinimum);
            Gizmos.DrawWireSphere(Vector3.zero, (calibration.sourceMaximum - calibration.sourceMinimum).magnitude * 0.01f);
            Vector3 firstCornerInUnity = InverseMapAxes(
                (calibration.abbMinimumMillimeters + calibration.safetyMarginMillimeters - calibration.abbReferenceMillimeters) / scale);
            Vector3 oppositeCornerInUnity = InverseMapAxes(
                (calibration.abbMaximumMillimeters - calibration.safetyMarginMillimeters - calibration.abbReferenceMillimeters) / scale);
            Vector3 workspaceSizeInUnity = Vector3.Max(firstCornerInUnity, oppositeCornerInUnity)
                - Vector3.Min(firstCornerInUnity, oppositeCornerInUnity);
            Gizmos.color = Color.yellow;
            Gizmos.DrawWireCube((firstCornerInUnity + oppositeCornerInUnity) * 0.5f, workspaceSizeInUnity);
            if (Application.isPlaying)
            {
                Gizmos.color = LastError == null ? Color.green : Color.red;
                Gizmos.DrawWireSphere(InverseMapAxes((LastTargetPose.PositionMillimeters - calibration.abbReferenceMillimeters) / scale),
                    (oppositeCornerInUnity - firstCornerInUnity).magnitude * 0.01f);
            }
            Gizmos.matrix = previousMatrix;
            Gizmos.color = previousColor;
        }

        private Vector3 InverseMapAxes(Vector3 abbDisplacement) => axisMapping == AxisMapping.SameAxes ? abbDisplacement : new Vector3(abbDisplacement.x, abbDisplacement.z, -abbDisplacement.y);
    }
}
