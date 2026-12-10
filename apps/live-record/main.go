// Package main records Otobanana live audio without a browser.
//
// New site (2026-12): Cloudflare Realtime SFU over WebRTC/Opus.
// Flow: GET livestream (roomId) -> POST sessions -> GET tracks ->
// POST sessions/{sid}/tracks (remote mic) -> SDP offer -> answer ->
// PUT renegotiate -> Opus RTP -> Ogg.
package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/pion/interceptor"
	"github.com/pion/webrtc/v4"
	"github.com/pion/webrtc/v4/pkg/media/oggwriter"
)

const (
	defaultAPIBase = "https://otobanana.com"
	defaultOrigin  = "https://otobanana.com"
	defaultUA      = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
)

type iceServerJSON struct {
	URLs       any    `json:"urls"`
	Username   string `json:"username"`
	Credential string `json:"credential"`
}

type liveDetail struct {
	ID     string `json:"id"`
	RoomID string `json:"roomId"`
	Status string `json:"status"`
	Title  string `json:"title"`
	Host   struct {
		ID       string `json:"id"`
		Username string `json:"username"`
	} `json:"host"`
}

type rtcSession struct {
	SessionID  string          `json:"sessionId"`
	IceServers []iceServerJSON `json:"iceServers"`
}

type trackRef struct {
	UserID    string `json:"userId"`
	SessionID string `json:"sessionId"`
	TrackName string `json:"trackName"`
}

type sessionDescription struct {
	Type string `json:"type"`
	SDP  string `json:"sdp"`
}

type subscribeResponse struct {
	RequiresImmediateRenegotiation bool                `json:"requiresImmediateRenegotiation"`
	Tracks                         []trackRef          `json:"tracks"`
	SessionDescription             *sessionDescription `json:"sessionDescription"`
	ErrorCode                      string              `json:"errorCode"`
	ErrorDescription               string              `json:"errorDescription"`
}

type recordOpts struct {
	APIBase   string
	Cookie    string
	StreamID  string
	OutPath   string
	MaxDur    time.Duration
	RelayOnly bool
}

func main() {
	log.SetFlags(log.LstdFlags | log.Lmicroseconds)

	var (
		cookie    = flag.String("cookie", envOr("OTOBANANA_COOKIE", ""), "full otobanana.com Cookie header (access_token + refresh_token)")
		streamID  = flag.String("stream-id", "", "livestream id (business id; roomId is resolved from it)")
		outPath   = flag.String("out", "audio.ogg", "output Opus/Ogg path")
		maxSec    = flag.Int("max-sec", 30, "max record duration seconds")
		apiBase   = flag.String("api-base", defaultAPIBase, "Otobanana API base")
		pickLive  = flag.Bool("pick-live", false, "auto-pick a public live stream (needs auth)")
		insecure  = flag.Bool("insecure", false, "skip TLS verification (debug/proxy only)")
		relayOnly = flag.Bool("ice-relay", false, "use TURN relay candidates only (debug)")
	)
	flag.Parse()

	if *insecure {
		http.DefaultTransport.(*http.Transport).TLSClientConfig = &tls.Config{
			InsecureSkipVerify: true, //nolint:gosec // explicit debug flag
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	ck := strings.TrimSpace(*cookie)
	if ck == "" {
		log.Fatal("need -cookie (or OTOBANANA_COOKIE)")
	}

	id := strings.TrimSpace(*streamID)
	if id == "" && *pickLive {
		picked, err := pickLiveStream(ctx, strings.TrimRight(*apiBase, "/"), ck)
		if err != nil {
			log.Fatalf("pick-live: %v", err)
		}
		id = picked
		log.Printf("picked stream=%s", id)
	}
	if id == "" {
		log.Fatal("need -stream-id or -pick-live")
	}

	maxDur := time.Duration(*maxSec) * time.Second
	if maxDur <= 0 {
		maxDur = 30 * time.Second
	}

	if err := record(ctx, recordOpts{
		APIBase:  strings.TrimRight(*apiBase, "/"),
		Cookie:   ck,
		StreamID:  id,
		OutPath:   *outPath,
		MaxDur:    maxDur,
		RelayOnly: *relayOnly,
	}); err != nil {
		log.Fatalf("record: %v", err)
	}
	log.Printf("done out=%s", *outPath)
}

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

func httpJSON(ctx context.Context, method, rawURL, cookie string, body any) ([]byte, int, error) {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, 0, err
		}
		rdr = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, rawURL, rdr)
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("User-Agent", defaultUA)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Origin", defaultOrigin)
	req.Header.Set("Referer", defaultOrigin+"/")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if cookie != "" {
		req.Header.Set("Cookie", cookie)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, res.StatusCode, err
	}
	return raw, res.StatusCode, nil
}

func pickLiveStream(ctx context.Context, base, cookie string) (string, error) {
	raw, status, err := httpJSON(ctx, http.MethodGet,
		base+"/api/livestreams?status=live&sort=new&pageSize=1", cookie, nil)
	if err != nil {
		return "", err
	}
	if status < 200 || status >= 300 {
		return "", fmt.Errorf("livestream list HTTP %d: %s", status, truncate(string(raw), 300))
	}
	var page struct {
		Results []struct {
			ID string `json:"id"`
		} `json:"results"`
		Items []struct {
			ID string `json:"id"`
		} `json:"items"`
	}
	if err := json.Unmarshal(raw, &page); err != nil {
		return "", err
	}
	if len(page.Results) > 0 && page.Results[0].ID != "" {
		return page.Results[0].ID, nil
	}
	if len(page.Items) > 0 && page.Items[0].ID != "" {
		return page.Items[0].ID, nil
	}
	return "", errors.New("no live stream found")
}

func fetchDetail(ctx context.Context, opts recordOpts) (liveDetail, error) {
	raw, status, err := httpJSON(ctx, http.MethodGet,
		opts.APIBase+"/api/livestreams/"+opts.StreamID, opts.Cookie, nil)
	if err != nil {
		return liveDetail{}, fmt.Errorf("livestream detail: %w", err)
	}
	if status < 200 || status >= 300 {
		return liveDetail{}, fmt.Errorf("livestream detail HTTP %d: %s", status, truncate(string(raw), 400))
	}
	var d liveDetail
	if err := json.Unmarshal(raw, &d); err != nil {
		return liveDetail{}, fmt.Errorf("livestream detail json: %w", err)
	}
	if d.RoomID == "" {
		return liveDetail{}, errors.New("livestream detail missing roomId")
	}
	if d.Status != "" && d.Status != "live" {
		return liveDetail{}, fmt.Errorf("livestream is %s", d.Status)
	}
	return d, nil
}

func createSession(ctx context.Context, opts recordOpts, roomID string) (rtcSession, error) {
	raw, status, err := httpJSON(ctx, http.MethodPost,
		opts.APIBase+"/api/rtc/rooms/"+roomID+"/sessions", opts.Cookie, map[string]any{})
	if err != nil {
		return rtcSession{}, fmt.Errorf("rtc session: %w", err)
	}
	if status < 200 || status >= 300 {
		return rtcSession{}, fmt.Errorf("rtc session HTTP %d: %s", status, truncate(string(raw), 400))
	}
	var s rtcSession
	if err := json.Unmarshal(raw, &s); err != nil {
		return rtcSession{}, fmt.Errorf("rtc session json: %w", err)
	}
	if s.SessionID == "" {
		return rtcSession{}, errors.New("rtc session missing sessionId")
	}
	return s, nil
}

func listTracks(ctx context.Context, opts recordOpts, roomID string) ([]trackRef, error) {
	raw, status, err := httpJSON(ctx, http.MethodGet,
		opts.APIBase+"/api/rtc/rooms/"+roomID+"/tracks", opts.Cookie, nil)
	if err != nil {
		return nil, err
	}
	if status < 200 || status >= 300 {
		return nil, fmt.Errorf("tracks HTTP %d: %s", status, truncate(string(raw), 300))
	}
	var tracks []trackRef
	if err := json.Unmarshal(raw, &tracks); err != nil {
		return nil, err
	}
	return tracks, nil
}

func waitForHostTrack(ctx context.Context, opts recordOpts, roomID, selfSession string) (trackRef, error) {
	deadline := time.Now().Add(30 * time.Second)
	for {
		tracks, err := listTracks(ctx, opts, roomID)
		if err == nil {
			for _, t := range tracks {
				if t.SessionID != "" && t.SessionID != selfSession && t.TrackName != "" {
					return t, nil
				}
			}
		} else {
			log.Printf("tracks: %v", err)
		}
		if time.Now().After(deadline) {
			if err != nil {
				return trackRef{}, err
			}
			return trackRef{}, errors.New("no host track published within 30s")
		}
		select {
		case <-ctx.Done():
			return trackRef{}, ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
}

func subscribeTrack(ctx context.Context, opts recordOpts, roomID, selfSession string, host trackRef) (subscribeResponse, error) {
	body := map[string]any{
		"tracks": []map[string]string{{
			"location":  "remote",
			"sessionId": host.SessionID,
			"trackName": host.TrackName,
		}},
	}
	raw, status, err := httpJSON(ctx, http.MethodPost,
		opts.APIBase+"/api/rtc/rooms/"+roomID+"/sessions/"+selfSession+"/tracks", opts.Cookie, body)
	if err != nil {
		return subscribeResponse{}, fmt.Errorf("subscribe: %w", err)
	}
	if status < 200 || status >= 300 {
		return subscribeResponse{}, fmt.Errorf("subscribe HTTP %d: %s", status, truncate(string(raw), 400))
	}
	var out subscribeResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return subscribeResponse{}, fmt.Errorf("subscribe json: %w", err)
	}
	if out.ErrorCode != "" {
		return out, fmt.Errorf("subscribe: %s %s", out.ErrorCode, out.ErrorDescription)
	}
	if out.SessionDescription == nil || out.SessionDescription.SDP == "" {
		return out, fmt.Errorf("subscribe missing offer: %s", truncate(string(raw), 300))
	}
	return out, nil
}

func renegotiate(ctx context.Context, opts recordOpts, roomID, selfSession string, answer webrtc.SessionDescription) error {
	raw, status, err := httpJSON(ctx, http.MethodPut,
		opts.APIBase+"/api/rtc/rooms/"+roomID+"/sessions/"+selfSession+"/renegotiate", opts.Cookie,
		map[string]any{
			"sessionDescription": map[string]string{
				"type": "answer",
				"sdp":  answer.SDP,
			},
		})
	if err != nil {
		return fmt.Errorf("renegotiate: %w", err)
	}
	if status < 200 || status >= 300 {
		return fmt.Errorf("renegotiate HTTP %d: %s", status, truncate(string(raw), 400))
	}
	return nil
}

func closeSession(opts recordOpts, roomID, selfSession string) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, status, err := httpJSON(ctx, http.MethodDelete,
		opts.APIBase+"/api/rtc/rooms/"+roomID+"/sessions/"+selfSession, opts.Cookie, nil)
	if err != nil {
		log.Printf("close session: %v", err)
		return
	}
	log.Printf("close session status=%d", status)
}

func record(ctx context.Context, opts recordOpts) error {
	detail, err := fetchDetail(ctx, opts)
	if err != nil {
		return err
	}
	log.Printf("stream=%s room=%s title=%q host=%s", detail.ID, detail.RoomID, detail.Title, detail.Host.Username)

	sess, err := createSession(ctx, opts, detail.RoomID)
	if err != nil {
		return err
	}
	log.Printf("rtc session=%s iceServers=%d", sess.SessionID, len(sess.IceServers))
	defer closeSession(opts, detail.RoomID, sess.SessionID)

	host, err := waitForHostTrack(ctx, opts, detail.RoomID, sess.SessionID)
	if err != nil {
		return err
	}
	log.Printf("host track session=%s name=%s", host.SessionID, host.TrackName)

	sub, err := subscribeTrack(ctx, opts, detail.RoomID, sess.SessionID, host)
	if err != nil {
		return err
	}

	mediaEngine := &webrtc.MediaEngine{}
	if err := mediaEngine.RegisterDefaultCodecs(); err != nil {
		return err
	}
	registry := &interceptor.Registry{}
	if err := webrtc.RegisterDefaultInterceptors(mediaEngine, registry); err != nil {
		return err
	}
	api := webrtc.NewAPI(
		webrtc.WithMediaEngine(mediaEngine),
		webrtc.WithInterceptorRegistry(registry),
	)

	policy := webrtc.ICETransportPolicyAll
	if opts.RelayOnly {
		policy = webrtc.ICETransportPolicyRelay
	}
	pc, err := api.NewPeerConnection(webrtc.Configuration{
		ICEServers:         toICEServers(sess.IceServers),
		BundlePolicy:       webrtc.BundlePolicyMaxBundle,
		ICETransportPolicy: policy,
	})
	if err != nil {
		return fmt.Errorf("peer connection: %w", err)
	}
	defer pc.Close()

	var (
		writeMu   sync.Mutex
		ogg       *oggwriter.OggWriter
		oggErr    error
		pktCount  int64
		trackDone = make(chan struct{})
		pcDone    = make(chan struct{})
		onceDone  sync.Once
	)

	pc.OnTrack(func(track *webrtc.TrackRemote, _ *webrtc.RTPReceiver) {
		codec := track.Codec()
		log.Printf("ontrack kind=%s codec=%s ssrc=%d", track.Kind().String(), codec.MimeType, track.SSRC())
		if track.Kind() != webrtc.RTPCodecTypeAudio {
			return
		}
		writeMu.Lock()
		if ogg == nil {
			ogg, oggErr = oggwriter.New(opts.OutPath, 48000, 2)
		}
		writer := ogg
		writeMu.Unlock()
		if oggErr != nil || writer == nil {
			log.Printf("ogg writer: %v", oggErr)
			onceDone.Do(func() { close(trackDone) })
			return
		}
		defer onceDone.Do(func() { close(trackDone) })
		for {
			pkt, _, readErr := track.ReadRTP()
			if readErr != nil {
				if !errors.Is(readErr, io.EOF) && !strings.Contains(readErr.Error(), "closed") {
					log.Printf("read rtp: %v", readErr)
				}
				return
			}
			writeMu.Lock()
			werr := writer.WriteRTP(pkt)
			writeMu.Unlock()
			if werr != nil {
				log.Printf("write ogg: %v", werr)
				return
			}
			pktCount++
			if pktCount == 1 || pktCount%250 == 0 {
				log.Printf("rtp pkt=%d", pktCount)
			}
		}
	})
	candCount := 0
	pc.OnICECandidate(func(c *webrtc.ICECandidate) {
		if c == nil {
			log.Printf("ice gathering complete (%d candidates)", candCount)
			return
		}
		candCount++
	})
	pc.OnICEConnectionStateChange(func(s webrtc.ICEConnectionState) {
		log.Printf("ice=%s", s.String())
	})
	pc.OnConnectionStateChange(func(s webrtc.PeerConnectionState) {
		log.Printf("pc=%s", s.String())
		if s == webrtc.PeerConnectionStateFailed || s == webrtc.PeerConnectionStateClosed {
			onceDone.Do(func() { close(pcDone) })
		}
	})

	offer := webrtc.SessionDescription{
		Type: webrtc.NewSDPType(sub.SessionDescription.Type),
		SDP:  sub.SessionDescription.SDP,
	}
	if err := pc.SetRemoteDescription(offer); err != nil {
		return fmt.Errorf("set remote offer: %w", err)
	}
	// Pion derives recvonly transceivers from the SFU's sendonly offer.
	answer, err := pc.CreateAnswer(nil)
	if err != nil {
		return fmt.Errorf("create answer: %w", err)
	}
	gatherComplete := webrtc.GatheringCompletePromise(pc)
	if err := pc.SetLocalDescription(answer); err != nil {
		return fmt.Errorf("set local answer: %w", err)
	}
	select {
	case <-gatherComplete:
	case <-time.After(15 * time.Second):
		log.Printf("ice gather timeout; sending answer without all candidates")
	case <-ctx.Done():
		return ctx.Err()
	}
	local := pc.LocalDescription()
	if local == nil {
		return errors.New("nil local description")
	}
	log.Printf("answer ready (%d candidates)", candCount)
	if err := renegotiate(ctx, opts, detail.RoomID, sess.SessionID, *local); err != nil {
		return err
	}
	log.Printf("renegotiate ok; recording")

	deadline := time.NewTimer(opts.MaxDur)
	defer deadline.Stop()

	select {
	case <-ctx.Done():
		log.Printf("interrupted")
	case <-deadline.C:
		log.Printf("max duration reached")
	case <-trackDone:
		log.Printf("track ended")
	case <-pcDone:
		log.Printf("peer connection closed")
	}

	writeMu.Lock()
	if ogg != nil {
		_ = ogg.Close()
	}
	writeMu.Unlock()

	if pktCount == 0 {
		return errors.New("no RTP packets recorded (join/subscribe/renegotiate may have failed)")
	}
	log.Printf("finished packets=%d", pktCount)
	return nil
}

func toICEServers(in []iceServerJSON) []webrtc.ICEServer {
	out := make([]webrtc.ICEServer, 0, len(in))
	for _, s := range in {
		out = append(out, webrtc.ICEServer{
			URLs:       normalizeURLs(s.URLs),
			Username:   s.Username,
			Credential: s.Credential,
		})
	}
	return out
}

func normalizeURLs(v any) []string {
	switch x := v.(type) {
	case string:
		if x != "" {
			return []string{x}
		}
	case []any:
		out := make([]string, 0, len(x))
		for _, e := range x {
			if s, ok := e.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	case []string:
		return x
	}
	return nil
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}
