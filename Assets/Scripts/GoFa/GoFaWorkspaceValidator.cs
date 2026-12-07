using UnityEngine;

namespace TheWanderer.GoFa
{
    // Checks individual poses. Reachability and path clearance require separate checks.
    public static class GoFaWorkspaceValidator
    {
        public static bool IsFinite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
        public static bool IsFinite(Vector3 value) => IsFinite(value.x) && IsFinite(value.y) && IsFinite(value.z);
        public static bool IsFinite(Quaternion rotation) => IsFinite(rotation.x) && IsFinite(rotation.y) && IsFinite(rotation.z) && IsFinite(rotation.w);
        public static bool IsRotation(Quaternion rotation) => IsFinite(rotation) &&
            Mathf.Abs(rotation.x*rotation.x + rotation.y*rotation.y + rotation.z*rotation.z + rotation.w*rotation.w - 1f) <= 0.01f;

        public static bool TryGetInterior(Vector3 minimum, Vector3 maximum, Vector3 margin,
            out Vector3 usableMinimum, out Vector3 usableMaximum, out string error)
        {
            usableMinimum = minimum + margin;
            usableMaximum = maximum - margin;
            error = null;
            if (!IsFinite(minimum) || !IsFinite(maximum) || !IsFinite(margin) ||
                !IsFinite(usableMinimum) || !IsFinite(usableMaximum) ||
                margin.x < 0 || margin.y < 0 || margin.z < 0 ||
                usableMinimum.x >= usableMaximum.x || usableMinimum.y >= usableMaximum.y || usableMinimum.z >= usableMaximum.z)
            {
                error = "Enter finite workspace bounds and nonnegative margins that leave room on every axis.";
                return false;
            }
            return true;
        }

        public static bool Contains(Vector3 position, Vector3 minimum, Vector3 maximum) => IsFinite(position) &&
            position.x >= minimum.x && position.x <= maximum.x && position.y >= minimum.y && position.y <= maximum.y && position.z >= minimum.z && position.z <= maximum.z;

        public static bool TryValidate(GoFaTargetPose target, Vector3 minimum, Vector3 maximum, Vector3 margin,
            bool restrictOrientation, Quaternion referenceRotation, float maximumAngleDegrees, out string error)
        {
            if (!TryGetInterior(minimum, maximum, margin, out Vector3 usableMinimum, out Vector3 usableMaximum, out error)) return false;
            if (!IsRotation(target.Rotation))
            {
                error = "The target orientation must be a valid unit quaternion.";
                return false;
            }
            if (!Contains(target.PositionMillimeters, usableMinimum, usableMaximum))
            {
                error = $"Target position {target.PositionMillimeters} mm is invalid or outside [{usableMinimum}, {usableMaximum}] mm.";
                return false;
            }
            if (restrictOrientation && (!IsRotation(referenceRotation) || !IsFinite(maximumAngleDegrees) ||
                maximumAngleDegrees < 0 || maximumAngleDegrees > 180 ||
                Quaternion.Angle(referenceRotation, target.Rotation) > maximumAngleDegrees))
            {
                error = "The target orientation is outside the allowed angle, or the angle settings are invalid.";
                return false;
            }
            error = null;
            return true;
        }
    }
}
