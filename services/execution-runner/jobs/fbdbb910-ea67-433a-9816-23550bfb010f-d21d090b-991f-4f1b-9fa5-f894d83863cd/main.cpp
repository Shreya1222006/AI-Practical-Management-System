#include <iostream>
#include <vector>
using namespace std;

int main() {
    int n,m;
    cin >> n>>m;
    vector<int> values(n);
    for (int& value : values) cin >> value;
    
    int start=0,end=n-1;
    while(start<=end){
        if(values[start]+values[end]==m){
            return `{start} {end}`
        }else if(values[start]+values[end]>m){
            end--;
        }else{
            start++;
        }
    }
    return 0;
}