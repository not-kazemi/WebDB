package server

import (
	"fmt"
	"net"
	"sort"
)

var (
	_, tailscaleCIDR, _ = net.ParseCIDR("100.64.0.0/10")
	_, apipaCIDR, _     = net.ParseCIDR("169.254.0.0/16")
)

// DiscoverAddresses inspects active network interfaces and classifies LAN and Tailscale URLs.
func DiscoverAddresses(port int) (lanURLs []string, tailscaleURLs []string) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, nil
	}

	lanSeen := make(map[string]struct{})
	tsSeen := make(map[string]struct{})

	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, addr := range addrs {
			var ip net.IP
			switch v := addr.(type) {
			case *net.IPNet:
				ip = v.IP
			case *net.IPAddr:
				ip = v.IP
			}
			ip4 := ip.To4()
			if ip4 == nil || ip4.IsLoopback() || apipaCIDR.Contains(ip4) {
				continue
			}
			url := fmt.Sprintf("http://%s:%d", ip4.String(), port)
			if tailscaleCIDR.Contains(ip4) {
				if _, ok := tsSeen[url]; !ok {
					tsSeen[url] = struct{}{}
					tailscaleURLs = append(tailscaleURLs, url)
				}
			} else if ip4.IsPrivate() {
				if _, ok := lanSeen[url]; !ok {
					lanSeen[url] = struct{}{}
					lanURLs = append(lanURLs, url)
				}
			}
		}
	}

	sort.Strings(lanURLs)
	sort.Strings(tailscaleURLs)
	return lanURLs, tailscaleURLs
}
