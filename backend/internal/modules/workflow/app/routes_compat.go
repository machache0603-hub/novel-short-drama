package app

import "backend/internal/modules/workflow/providers/routes"

type routeMember = routes.Member
type modelRoute = routes.Route
type routeRegistry = routes.Registry

func cloneRoutes(in []modelRoute) []modelRoute { return routes.CloneRoutes(in) }
func sortedMembers(g modelRoute) []routeMember { return routes.SortedMembers(g) }
