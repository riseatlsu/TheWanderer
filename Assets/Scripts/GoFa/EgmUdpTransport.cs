using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;
using Abb.Egm;
using Google.Protobuf;
using UnityEngine;

namespace TheWanderer.GoFa
{
    /* EGM receive/parse/message-construction code adapted from MainWindow.xaml.cs in
     * riseatlsu/egm-for-abb-robots. Unity lifecycle, continuous target delivery,
     * validation and network-mode selection are project-specific. */

    // The ABB controller sends first. Unity replies with the latest accepted pose.
    public sealed class EgmUdpTransport : MonoBehaviour
    {
        private enum NetworkMode
        {
            RobotStudioLoopback,
            PhysicalController
        }

        [Header("EGM Network")]
        [Tooltip("Use Physical Controller for the GoFa or RobotStudio Loopback for a local virtual controller.")]
        [SerializeField] private NetworkMode networkMode = NetworkMode.RobotStudioLoopback;
        [Tooltip("Use 127.0.0.1 for local RobotStudio or the Unity PC's Ethernet address for the GoFa. Use 0.0.0.0 to listen on all IPv4 interfaces.")]
        [SerializeField] private string localBindAddress = "127.0.0.1";
        [SerializeField, Range(1024, 65535)] private int localPort = 6511;
        [SerializeField, Min(0.1f)] private float connectionTimeoutSeconds = 1f;

        // Unity and the receive thread share these values.
        private readonly object stateLock = new object();
        private readonly object targetLock = new object();

        private UdpClient udpClient;
        private Thread receiveThread;
        private volatile bool stopRequested;
        private bool transmissionEnabled;
        private bool hasTargetPose;
        private GoFaTargetPose latestTargetPose;

        private GoFaConnectionState connectionState = GoFaConnectionState.Disabled;
        private string lastError;
        private long lastPacketUtcTicks;
        private uint nextReplySequence;
        private bool hasFeedbackPose;
        private Vector3 lastFeedbackPositionMillimeters;
        private Quaternion lastFeedbackRotation = Quaternion.identity;

        public GoFaConnectionState ConnectionState
        {
            get
            {
                lock (stateLock)
                {
                    return connectionState;
                }
            }
        }

        public string LastError
        {
            get
            {
                lock (stateLock)
                {
                    return lastError;
                }
            }
        }

        public bool TryGetFeedbackPose(out Vector3 positionMillimeters, out Quaternion rotation)
        {
            lock (stateLock)
            {
                positionMillimeters = lastFeedbackPositionMillimeters;
                rotation = lastFeedbackRotation;
                return hasFeedbackPose;
            }
        }

        public void SetListening(bool shouldListen)
        {
            if (shouldListen)
            {
                StartListening();
            }
            else
            {
                StopListening();
            }
        }

        public void SetTransmissionEnabled(bool enabled)
        {
            lock (targetLock)
            {
                transmissionEnabled = enabled;
            }
        }

        public void SetTarget(GoFaTargetPose targetPose)
        {
            if (!IsFinite(targetPose))
            {
                ClearTarget();
                return;
            }

            lock (targetLock)
            {
                latestTargetPose = targetPose;
                hasTargetPose = true;
            }
        }

        public void ClearTarget()
        {
            lock (targetLock)
            {
                hasTargetPose = false;
            }
        }

        private void StartListening()
        {
            if (receiveThread != null && receiveThread.IsAlive)
            {
                return;
            }

            if (!IPAddress.TryParse(localBindAddress?.Trim(), out IPAddress bindAddress) ||
                bindAddress.AddressFamily != AddressFamily.InterNetwork)
            {
                SetError("Enter a valid IPv4 address for the Unity PC.");
                return;
            }

            if (networkMode == NetworkMode.RobotStudioLoopback && !IPAddress.IsLoopback(bindAddress))
            {
                SetError("Use a loopback address for local RobotStudio. For the GoFa, select Physical Controller and use the Unity PC's Ethernet address.");
                return;
            }

            if (localPort < 1024 || localPort > 65535)
            {
                SetError("Enter an EGM port between 1024 and 65535.");
                return;
            }

            try
            {
                UdpClient newClient = new UdpClient(new IPEndPoint(bindAddress, localPort));
                newClient.Client.ReceiveTimeout = 250;

                stopRequested = false;
                udpClient = newClient;
                receiveThread = new Thread(() => ReceiveLoop(newClient))
                {
                    IsBackground = true,
                    Name = "Wanderer GoFa EGM UDP"
                };

                SetState(GoFaConnectionState.WaitingForController, null);
                receiveThread.Start();
            }
            catch (Exception exception)
            {
                SetError($"Could not listen for EGM on {localBindAddress}:{localPort}. {exception.Message}");
            }
        }

        private void StopListening()
        {
            Thread thread = receiveThread;
            UdpClient client = udpClient;

            if (thread == null && client == null)
            {
                SetState(GoFaConnectionState.Disabled, null);
                return;
            }

            stopRequested = true;

            try
            {
                client?.Close();
            }
            catch (ObjectDisposedException)
            {
                // The socket is already closed.
            }

            if (thread != null && thread != Thread.CurrentThread && thread.IsAlive)
            {
                thread.Join(500);
            }

            receiveThread = null;
            udpClient = null;
            SetState(GoFaConnectionState.Disabled, null);
        }

        private void ReceiveLoop(UdpClient client)
        {
            IPEndPoint controllerEndpoint = new IPEndPoint(IPAddress.Any, 0);

            try
            {
                while (!stopRequested)
                {
                    byte[] packet;

                    try
                    {
                        packet = client.Receive(ref controllerEndpoint);
                    }
                    catch (SocketException exception) when (exception.SocketErrorCode == SocketError.TimedOut)
                    {
                        continue;
                    }
                    catch (ObjectDisposedException) when (stopRequested)
                    {
                        break;
                    }
                    catch (SocketException) when (stopRequested)
                    {
                        break;
                    }

                    if (!TryParseControllerPacket(packet, out EgmRobot robotMessage, out string parseError))
                    {
                        SetError(parseError);
                        continue;
                    }

                    lock (stateLock)
                    {
                        lastPacketUtcTicks = DateTime.UtcNow.Ticks;
                        UpdateFeedbackPose(robotMessage);
                        connectionState = GoFaConnectionState.ReceivingEgm;
                        lastError = null;
                    }

                    bool shouldTransmit;
                    GoFaTargetPose targetPose;

                    lock (targetLock)
                    {
                        shouldTransmit = transmissionEnabled && hasTargetPose;
                        targetPose = latestTargetPose;
                    }

                    if (!shouldTransmit)
                    {
                        SetState(GoFaConnectionState.Ready, null);
                        continue;
                    }

                    byte[] response = BuildPoseCorrection(targetPose);
                    int bytesSent = client.Send(response, response.Length, controllerEndpoint);

                    if (bytesSent != response.Length)
                    {
                        SetError("Could not send the full EGM reply.");
                        continue;
                    }

                    lock (stateLock)
                    {
                        connectionState = GoFaConnectionState.SendingTargets;
                    }
                }
            }
            catch (Exception exception)
            {
                if (!stopRequested)
                {
                    SetError($"Stopped receiving EGM packets. {exception.Message}");
                }
            }
            finally
            {
                client.Close();
            }
        }

        private static bool TryParseControllerPacket(
            byte[] packet,
            out EgmRobot robotMessage,
            out string error)
        {
            robotMessage = null;
            error = null;

            if (packet == null || packet.Length == 0)
            {
                error = "Received an empty EGM packet.";
                return false;
            }

            try
            {
                robotMessage = EgmRobot.Parser.ParseFrom(packet);
            }
            catch (InvalidProtocolBufferException exception)
            {
                error = $"Could not read the EGM packet. {exception.Message}";
                return false;
            }

            if (robotMessage.Header == null ||
                !robotMessage.Header.HasSeqno ||
                !robotMessage.Header.HasTm ||
                robotMessage.Header.Mtype != EgmHeader.Types.MessageType.MsgtypeData)
            {
                error = "The EGM packet has an invalid data header.";
                return false;
            }

            return true;
        }

        private byte[] BuildPoseCorrection(GoFaTargetPose targetPose)
        {
            /* Send message containing new positions to robot in EGM format.
             * This is the primary method used to move the robot in cartesian coordinates. */
            using (MemoryStream memoryStream = new MemoryStream())
            {
                EgmSensor message = new EgmSensor();
                /* Prepare a new message in EGM format */
                CreatePoseMessage(message, targetPose);

                message.WriteTo(memoryStream);
                return memoryStream.ToArray();
            }
        }

        private void CreatePoseMessage(EgmSensor message, GoFaTargetPose targetPose)
        {
            /* Create a message in EGM format specifying a new location to where
               the ABB robot should move to. The message contains a header with general
               information and a body with the planned trajectory.

               Notice that in order for this code to work, your robot must be running a EGM client
               in RAPID containing EGMActPose and EGMRunPose methods. */

            Quaternion rotation = targetPose.Rotation;
            Vector3 position = targetPose.PositionMillimeters;

            EgmHeader hdr = new EgmHeader();
            hdr.Seqno = nextReplySequence++;
            hdr.Tm = CurrentTimestampMilliseconds();
            hdr.Mtype = EgmHeader.Types.MessageType.MsgtypeCorrection;

            message.Header = hdr;
            EgmPlanned planned_trajectory = new EgmPlanned();
            EgmPose cartesian_pos = new EgmPose();
            EgmCartesian tcp_p = new EgmCartesian();
            EgmQuaternion quaternion_p = new EgmQuaternion();

            /* Translation values */
            tcp_p.X = position.x;
            tcp_p.Y = position.y;
            tcp_p.Z = position.z;

            /* Rotation values (in ABB scalar-first quaternion order) */
            quaternion_p.U0 = rotation.w;
            quaternion_p.U1 = rotation.x;
            quaternion_p.U2 = rotation.y;
            quaternion_p.U3 = rotation.z;

            cartesian_pos.Pos = tcp_p;
            cartesian_pos.Orient = quaternion_p;

            planned_trajectory.Cartesian = cartesian_pos;
            message.Planned = planned_trajectory;
        }

        // A timeout updates the status. Transmission can resume if packets return.
        private void Update()
        {
            long receivedAtUtcTicks;
            GoFaConnectionState state;

            lock (stateLock)
            {
                receivedAtUtcTicks = lastPacketUtcTicks;
                state = connectionState;
            }

            if (receivedAtUtcTicks == 0 ||
                state == GoFaConnectionState.Disabled ||
                state == GoFaConnectionState.Error)
            {
                return;
            }

            double secondsSinceLastPacket = TimeSpan.FromTicks(DateTime.UtcNow.Ticks - receivedAtUtcTicks).TotalSeconds;
            if (secondsSinceLastPacket > connectionTimeoutSeconds)
            {
                SetState(GoFaConnectionState.WaitingForController, null);
            }
        }

        private void SetError(string error)
        {
            SetState(GoFaConnectionState.Error, error);
        }

        private void SetState(GoFaConnectionState state, string error)
        {
            lock (stateLock)
            {
                connectionState = state;
                lastError = error;
            }
        }

        // Copy feedback here. Read and update scene objects on Unity's main thread.
        private void UpdateFeedbackPose(EgmRobot robotMessage)
        {
            /* Parse the current robot position and rotation values from the message
               received from robot and update the related variables. */
            EgmPose feedbackPose = robotMessage.FeedBack?.Cartesian;

            if (feedbackPose?.Pos == null || feedbackPose.Orient == null)
            {
                hasFeedbackPose = false;
                return;
            }

            lastFeedbackPositionMillimeters = new Vector3(
                (float)feedbackPose.Pos.X,
                (float)feedbackPose.Pos.Y,
                (float)feedbackPose.Pos.Z);

            lastFeedbackRotation = new Quaternion(
                (float)feedbackPose.Orient.U1,
                (float)feedbackPose.Orient.U2,
                (float)feedbackPose.Orient.U3,
                (float)feedbackPose.Orient.U0);

            hasFeedbackPose = true;
        }

        // Creates a monotonic timestamp for EGM packets
        private static uint CurrentTimestampMilliseconds()
        {
            long timestamp = Stopwatch.GetTimestamp();
            return unchecked((uint)(timestamp * 1000L / Stopwatch.Frequency));
        }

        private static bool IsFinite(GoFaTargetPose targetPose)
        {
            Vector3 position = targetPose.PositionMillimeters;
            Quaternion rotation = targetPose.Rotation;

            return IsFinite(position.x) && IsFinite(position.y) && IsFinite(position.z) &&
                   IsFinite(rotation.x) && IsFinite(rotation.y) &&
                   IsFinite(rotation.z) && IsFinite(rotation.w);
        }

        private static bool IsFinite(float value)
        {
            return !float.IsNaN(value) && !float.IsInfinity(value);
        }

        private void OnDisable()
        {
            SetTransmissionEnabled(false);
            ClearTarget();
            StopListening();
        }

        private void OnApplicationQuit()
        {
            SetTransmissionEnabled(false);
            ClearTarget();
            StopListening();
        }
    }
}
