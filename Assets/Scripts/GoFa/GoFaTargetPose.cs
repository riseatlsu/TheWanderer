using UnityEngine;

namespace TheWanderer.GoFa
{
    // ABB tool pose shared with the EGM thread. Position is in millimeters.
    public readonly struct GoFaTargetPose
    {
        public Vector3 PositionMillimeters { get; }
        public Quaternion Rotation { get; }

        public GoFaTargetPose(Vector3 positionMillimeters, Quaternion rotation)
        {
            PositionMillimeters = positionMillimeters;
            Rotation = rotation;
        }

        public GoFaTargetPose WithRotation(Quaternion rotation)
        {
            return new GoFaTargetPose(PositionMillimeters, rotation);
        }
    }

    public enum GoFaConnectionState
    {
        Disabled,
        WaitingForController,
        ReceivingEgm,
        Ready,
        SendingTargets,
        Error
    }
}
