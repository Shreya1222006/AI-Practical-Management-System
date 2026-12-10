#include <iostream>
#include <vector>
using namespace std;

int main() {
    int n;
    vector<int>arr={1,2,3,4,6};
    cout<<"table of 2";
    for(int i=0;i<arr.size();i++){
        cout<<arr[i]*2<<" ";
    }
    return 0;
}