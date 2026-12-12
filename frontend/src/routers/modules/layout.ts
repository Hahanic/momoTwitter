import { type RouteRecordRaw } from 'vue-router'

const layoutRoutes: Array<RouteRecordRaw> = [
  {
    path: '/',
    component: () => import('@/views/layout/index.vue'),
    redirect: '/home',
    children: [
      {
        path: '/home',
        name: 'Home',
        component: () => import('@/views/layout/home/index.vue'),
      },
      {
        path: '/home/post/:postId/replies',
        name: 'PostDetail',
        component: () => import('@/views/layout/home/postDetail/index.vue'),
      },
      {
        path: '/notifications',
        name: 'Notifications',
        component: () => import('@/views/layout/notifications/index.vue'),
      },
      {
        path: '/profile/:username',
        name: 'Profile',
        component: () => import('@/views/layout/profile/index.vue'),
        redirect: (to) => {
          return { name: 'ProfilePosts', params: { username: to.params.username } }
        },
        children: [
          {
            path: '',
            name: 'ProfilePosts',
            component: () => import('@/views/layout/profile/children/posts.vue'),
          },
          {
            path: 'replies',
            name: 'ProfileReplies',
            component: () => import('@/views/layout/profile/children/replies.vue'),
          },
          {
            path: 'likes',
            name: 'ProfileLikes',
            component: () => import('@/views/layout/profile/children/likes.vue'),
          },
          {
            path: 'bookmarks',
            name: 'ProfileBookmarks',
            component: () => import('@/views/layout/profile/children/bookmarks.vue'),
          },
        ],
      },
      {
        path: '/groups',
        redirect: { name: 'Messages', query: { filter: 'groups' } },
      },
      {
        path: '/messages/:id?',
        name: 'Messages',
        component: () => import('@/views/layout/messages/index.vue'),
      },
      {
        path: '/bot/:id?',
        name: 'Bot',
        component: () => import('@/views/layout/bot/index.vue'),
      },
      {
        path: '/explore',
        name: 'Explore',
        redirect: '/explore/for_you',
        component: () => import('@/views/layout/explore/index.vue'),
        children: [
          {
            path: '/explore/for_you',
            name: 'ExploreForYou',
            component: () => import('@/views/layout/explore/children/for_you.vue'),
          },
          {
            path: '/explore/posts',
            name: 'ExploreSearchPosts',
            component: () => import('@/views/layout/explore/children/search_posts.vue'),
          },
          {
            path: '/explore/users',
            name: 'ExploreSearchUsers',
            component: () => import('@/views/layout/explore/children/search_users.vue'),
          },
          {
            path: ':pathMatch(.*)*',
            name: 'ExploreNotFound',
            component: () => import('@/components/status/exploreNotFound.vue'),
          },
        ],
      },
      {
        path: '/more',
        name: 'More',
        component: () => import('@/views/layout/more/index.vue'),
        children: [
          {
            path: 'account',
            name: 'MoreAccount',
            component: () => import('@/views/layout/more/account/index.vue'),
          },
          {
            path: 'settings',
            name: 'MoreSettings',
            component: () => import('@/views/layout/more/settings/index.vue'),
          },
          {
            path: 'security',
            name: 'MoreSecurity',
            component: () => import('@/views/layout/more/security/index.vue'),
          },
        ],
      },
      {
        path: ':pathMatch(.*)*',
        name: 'GlobalNotFound',
        component: () => import('@/components/status/globalNotFound.vue'),
      },
    ],
  },
]

export default layoutRoutes
