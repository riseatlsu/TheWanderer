using System;
using UnityEngine;

namespace TheWanderer.GoFa
{
    [Serializable]
    public sealed class GoFaWorkspaceCalibration
    {
        [Tooltip("Unity world reference. Measure source bounds from this point along the GoFa base axes.")]
        public Vector3 wandererReferenceWorld;
        [Tooltip("Usable Unity bounds measured from the reference. Give each axis a nonzero range.")]
        public Vector3 sourceMinimum;
        public Vector3 sourceMaximum;
        [Tooltip("Tool position in the ABB base frame. Use the same tool as the RAPID program.")]
        public Vector3 abbReferenceMillimeters;
        [Tooltip("Measured and verified tool bounds in ABB coordinates.")]
        public Vector3 abbMinimumMillimeters;
        public Vector3 abbMaximumMillimeters;
        public Vector3 safetyMarginMillimeters;

        public static Vector3 MapAxes(Vector3 unityDisplacement, GoFaCoordinateConverter.AxisMapping mapping) =>
            mapping == GoFaCoordinateConverter.AxisMapping.SameAxes ? unityDisplacement : new Vector3(unityDisplacement.x, -unityDisplacement.z, unityDisplacement.y);

        public bool TryCalculateScale(GoFaCoordinateConverter.AxisMapping mapping, out float scale, out string error)
        {
            scale = 0;
            if (mapping != GoFaCoordinateConverter.AxisMapping.SameAxes &&
                mapping != GoFaCoordinateConverter.AxisMapping.GoFaReferenceModel)
            {
                error = "Unknown axis mapping.";
                return false;
            }
            if (!GoFaWorkspaceValidator.IsFinite(wandererReferenceWorld) ||
                !GoFaWorkspaceValidator.IsFinite(abbReferenceMillimeters) ||
                !GoFaWorkspaceValidator.TryGetInterior(sourceMinimum, sourceMaximum, Vector3.zero,
                    out _, out _, out error))
            {
                error = "Enter finite reference positions and source bounds with room on each axis.";
                return false;
            }
            if (!GoFaWorkspaceValidator.Contains(Vector3.zero, sourceMinimum, sourceMaximum))
            {
                error = "The Wanderer reference must be inside the source region.";
                return false;
            }
            if (!GoFaWorkspaceValidator.TryGetInterior(abbMinimumMillimeters, abbMaximumMillimeters,
                safetyMarginMillimeters, out Vector3 usableMinimum, out Vector3 usableMaximum, out error)) return false;
            if (!GoFaWorkspaceValidator.Contains(abbReferenceMillimeters, usableMinimum, usableMaximum))
            {
                error = "The ABB reference is outside the workspace after margins.";
                return false;
            }
            Vector3 mappedSourceMinimum = MapAxes(sourceMinimum, mapping);
            Vector3 mappedSourceMaximum = MapAxes(sourceMaximum, mapping);
            Vector3 mappedMinimum = Vector3.Min(mappedSourceMinimum, mappedSourceMaximum);
            Vector3 mappedMaximum = Vector3.Max(mappedSourceMinimum, mappedSourceMaximum);
            // The tightest side of any axis sets the scale for the whole path.
            scale = float.PositiveInfinity;
            for (int axis = 0; axis < 3; axis++)
            {
                if (mappedMinimum[axis] < 0)
                    scale = Mathf.Min(scale, (abbReferenceMillimeters[axis] - usableMinimum[axis]) / -mappedMinimum[axis]);
                if (mappedMaximum[axis] > 0)
                    scale = Mathf.Min(scale, (usableMaximum[axis] - abbReferenceMillimeters[axis]) / mappedMaximum[axis]);
            }
            if (!GoFaWorkspaceValidator.IsFinite(scale) || scale <= 0)
            {
                error = "The source region cannot fit the ABB workspace at a positive scale.";
                return false;
            }
            error = null;
            return true;
        }

        public bool TryMap(Vector3 relativePosition, GoFaCoordinateConverter.AxisMapping mapping,
            out Vector3 positionMillimeters, out float scale, out string error)
        {
            positionMillimeters = default;
            if (!TryCalculateScale(mapping, out scale, out error)) return false;
            if (!GoFaWorkspaceValidator.Contains(relativePosition, sourceMinimum, sourceMaximum))
            {
                error = "Wanderer's position is invalid or outside the source region.";
                return false;
            }
            positionMillimeters = abbReferenceMillimeters + scale * MapAxes(relativePosition, mapping);
            if (!GoFaWorkspaceValidator.IsFinite(positionMillimeters))
            {
                error = "The mapped ABB position is outside the numeric range.";
                return false;
            }
            return true;
        }
    }
}
